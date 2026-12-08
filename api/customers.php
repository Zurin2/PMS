<?php
declare(strict_types=1);
// =============================================================
// PMS Inventory Tracking & Delivery Monitoring System
// File: api/customers.php
// Description: Customers (SCHOOL / OFFICE subtypes) + contacts.
//   GET ?mode=options                    compact list for dropdowns
//   GET ?id=N                            one customer (account totals + contacts)
//   GET ?type=&search=&page=&limit=      paginated list (contacts for that page only)
//   POST / PUT ?id=N                     contacts de-duplicated before saving
//   DELETE ?id=N                         409 when the customer has deliveries
// =============================================================

require_once __DIR__ . '/_bootstrap.php';
require_login();

const CUSTOMER_SCHOOL_LEVELS = ['ELEMENTARY', 'JUNIOR_HIGH', 'SENIOR_HIGH', 'COLLEGE', 'OTHER'];
const CUSTOMER_OFFICE_TYPES  = ['GOVERNMENT', 'PRIVATE'];
const CUSTOMER_CONTACT_TYPES = ['MOBILE', 'LANDLINE', 'EMAIL'];

$pdo = db();
$method = $_SERVER['REQUEST_METHOD'];

/** Optional text field: trimmed, null when blank, 400 when too long. */
function opt_text(array $b, string $key, int $max): ?string
{
    $v = str_param($b, $key);
    if (mb_strlen($v) > $max) {
        json_err($key . ' must be at most ' . $max . ' characters', 400);
    }
    return $v === '' ? null : $v;
}

/**
 * Validate subtype-specific body fields.
 * Returns [school_level, head_name, office_type, contact_person]; exits with json_err on failure.
 */
function customer_subtype_fields(array $b): array
{
    $type = strtoupper(str_param($b, 'customer_type'));
    if ($type !== 'SCHOOL' && $type !== 'OFFICE') {
        json_err('customer_type must be SCHOOL or OFFICE', 400);
    }

    if ($type === 'SCHOOL') {
        $level = strtoupper(str_param($b, 'school_level'));
        if ($level === '' || !in_array($level, CUSTOMER_SCHOOL_LEVELS, true)) {
            json_err('school_level is required for a SCHOOL customer (' . implode('/', CUSTOMER_SCHOOL_LEVELS) . ')', 400);
        }
        return ['school_level' => $level, 'head_name' => opt_text($b, 'head_name', 100), 'office_type' => null, 'contact_person' => null];
    }

    $otype = strtoupper(str_param($b, 'office_type'));
    if ($otype === '' || !in_array($otype, CUSTOMER_OFFICE_TYPES, true)) {
        json_err('office_type is required for an OFFICE customer (' . implode('/', CUSTOMER_OFFICE_TYPES) . ')', 400);
    }
    return ['school_level' => null, 'head_name' => null, 'office_type' => $otype, 'contact_person' => opt_text($b, 'contact_person', 100)];
}

/** Validate, normalize and de-duplicate the contacts array; exits on failure. */
function customer_contacts(array $b): array
{
    $contacts = $b['contacts'] ?? [];
    if (!is_array($contacts)) {
        json_err('contacts must be an array of {contact_type, contact_value}', 400);
    }
    $out = [];
    foreach ($contacts as $c) {
        if (!is_array($c)) {
            json_err('contacts must be an array of {contact_type, contact_value}', 400);
        }
        $ctype = strtoupper(trim((string)($c['contact_type'] ?? '')));
        $cval = trim((string)($c['contact_value'] ?? ''));
        if ($ctype === '' || !in_array($ctype, CUSTOMER_CONTACT_TYPES, true)) {
            json_err('contact_type must be one of ' . implode('/', CUSTOMER_CONTACT_TYPES), 400);
        }
        if ($cval === '' || mb_strlen($cval) > 120) {
            json_err('contact_value is required (max 120 characters)', 400);
        }
        // Same type + value (case-insensitive, like the database key) is kept once
        $key = $ctype . '|' . mb_strtolower($cval);
        $out[$key] = ['contact_type' => $ctype, 'contact_value' => $cval];
    }
    return array_values($out);
}

/** Common name/address/type validation for POST and PUT. */
function customer_base(array $b): array
{
    $name = str_param($b, 'name');
    $address = str_param($b, 'address');
    if ($name === '' || $address === '') {
        json_err('name and address are required', 400);
    }
    if (mb_strlen($name) > 150 || mb_strlen($address) > 255) {
        json_err('name must be at most 150 and address at most 255 characters', 400);
    }
    $type = strtoupper(str_param($b, 'customer_type'));
    if ($type !== 'SCHOOL' && $type !== 'OFFICE') {
        json_err('customer_type must be SCHOOL or OFFICE', 400);
    }
    return [$name, $address, $type];
}

function customer_out(array $r): array
{
    return cast_row($r, ['customer_id', 'delivery_count'], ['total_billed', 'total_paid', 'outstanding']);
}

/** Contacts for a set of customers, grouped by customer_id. */
function contacts_for(PDO $pdo, array $ids): array
{
    if ($ids === []) {
        return [];
    }
    $st = $pdo->prepare(
        'SELECT customer_id, contact_type, contact_value FROM customer_contact
          WHERE customer_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')
          ORDER BY contact_type, contact_value'
    );
    $st->execute(array_values($ids));
    $map = [];
    foreach ($st->fetchAll() as $c) {
        $map[(int)$c['customer_id']][] = ['contact_type' => $c['contact_type'], 'contact_value' => $c['contact_value']];
    }
    return $map;
}

function save_subtype_and_contacts(PDO $pdo, int $cid, string $type, array $sub, array $contacts): void
{
    if ($type === 'SCHOOL') {
        $pdo->prepare('INSERT INTO school (customer_id, school_level, head_name) VALUES (?, ?, ?)')
            ->execute([$cid, $sub['school_level'], $sub['head_name']]);
    } else {
        $pdo->prepare('INSERT INTO office (customer_id, office_type, contact_person) VALUES (?, ?, ?)')
            ->execute([$cid, $sub['office_type'], $sub['contact_person']]);
    }
    $st = $pdo->prepare('INSERT INTO customer_contact (customer_id, contact_type, contact_value) VALUES (?, ?, ?)');
    foreach ($contacts as $c) {
        $st->execute([$cid, $c['contact_type'], $c['contact_value']]);
    }
}

/* ---------- GET ---------- */
if ($method === 'GET') {
    if (str_param($_GET, 'mode') === 'options') {
        $rows = $pdo->query('SELECT customer_id, name, customer_type FROM customer ORDER BY name ASC')->fetchAll();
        json_ok(array_map(fn($r) => cast_row($r, ['customer_id']), $rows));
    }

    $id = int_param($_GET, 'id');
    if ($id > 0) {
        $st = $pdo->prepare('SELECT * FROM v_customer_account WHERE customer_id = ?');
        $st->execute([$id]);
        $row = $st->fetch();
        if (!$row) {
            json_err('Customer not found', 404);
        }
        $row = customer_out($row);
        $row['contacts'] = contacts_for($pdo, [$id])[$id] ?? [];
        json_ok($row);
    }

    $where = [];
    $args = [];
    $type = strtoupper(str_param($_GET, 'type'));
    if ($type !== '') {
        if ($type !== 'SCHOOL' && $type !== 'OFFICE') {
            json_err('Invalid type', 400);
        }
        $where[] = 'c.customer_type = ?';
        $args[] = $type;
    }
    $search = str_param($_GET, 'search');
    if ($search !== '') {
        $where[] = '(c.name LIKE ? OR c.address LIKE ? OR c.head_name LIKE ? OR c.contact_person LIKE ?
                     OR EXISTS (SELECT 1 FROM customer_contact cc
                                 WHERE cc.customer_id = c.customer_id AND cc.contact_value LIKE ?))';
        $like = like_pattern($search);
        array_push($args, $like, $like, $like, $like, $like);
    }
    $w = $where ? ' WHERE ' . implode(' AND ', $where) : '';

    $pg = pagination_params(20, 100);
    $total = count_of($pdo, 'SELECT COUNT(*) FROM v_customer_account c' . $w, $args);
    $st = $pdo->prepare(
        'SELECT * FROM v_customer_account c' . $w .
        ' ORDER BY c.name ASC, c.customer_id ASC LIMIT ' . $pg['limit'] . ' OFFSET ' . $pg['offset']
    );
    $st->execute($args);
    $rows = array_map('customer_out', $st->fetchAll());

    // Contacts only for the customers on this page
    $contacts = contacts_for($pdo, array_column($rows, 'customer_id'));
    foreach ($rows as &$r) {
        $r['contacts'] = $contacts[$r['customer_id']] ?? [];
    }
    unset($r);
    json_paginated($rows, $total, $pg['page'], $pg['limit']);
}

/* ---------- POST ---------- */
if ($method === 'POST') {
    $b = body();
    [$name, $address, $type] = customer_base($b);
    $sub = customer_subtype_fields($b);
    $contacts = customer_contacts($b);

    try {
        $pdo->beginTransaction();
        $pdo->prepare('INSERT INTO customer (name, address, customer_type) VALUES (?, ?, ?)')
            ->execute([$name, $address, $type]);
        $cid = (int)$pdo->lastInsertId();
        save_subtype_and_contacts($pdo, $cid, $type, $sub, $contacts);
        $pdo->commit();
    } catch (PDOException $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        if ($e->getCode() === '23000') {
            json_err('A customer with the same name and address already exists', 409);
        }
        throw $e;
    }

    json_ok(['customer_id' => $cid, 'contacts_saved' => count($contacts)], 201);
}

/* ---------- PUT ---------- */
if ($method === 'PUT') {
    $id = int_param($_GET, 'id');
    if ($id <= 0) {
        json_err('id is required', 400);
    }
    $st = $pdo->prepare('SELECT customer_type FROM customer WHERE customer_id = ?');
    $st->execute([$id]);
    $oldType = $st->fetchColumn();
    if ($oldType === false) {
        json_err('Customer not found', 404);
    }

    $b = body();
    [$name, $address, $type] = customer_base($b);
    $sub = customer_subtype_fields($b);
    $contacts = customer_contacts($b);

    // Bidding orders are office-only: an office with bidding history cannot become a school
    if ($oldType === 'OFFICE' && $type === 'SCHOOL'
        && count_of($pdo, "SELECT COUNT(*) FROM delivery WHERE customer_id = ? AND order_type = 'BIDDING'", [$id]) > 0) {
        json_err('This office has bidding deliveries and cannot be changed to a school', 409);
    }

    try {
        $pdo->beginTransaction();
        $pdo->prepare('UPDATE customer SET name = ?, address = ?, customer_type = ? WHERE customer_id = ?')
            ->execute([$name, $address, $type, $id]);
        // Replace subtype and contacts
        $pdo->prepare('DELETE FROM school WHERE customer_id = ?')->execute([$id]);
        $pdo->prepare('DELETE FROM office WHERE customer_id = ?')->execute([$id]);
        $pdo->prepare('DELETE FROM customer_contact WHERE customer_id = ?')->execute([$id]);
        save_subtype_and_contacts($pdo, $id, $type, $sub, $contacts);
        $pdo->commit();
    } catch (PDOException $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        if ($e->getCode() === '23000') {
            json_err('A customer with the same name and address already exists', 409);
        }
        throw $e;
    }

    json_ok(['ok' => true]);
}

/* ---------- DELETE ---------- */
if ($method === 'DELETE') {
    $id = int_param($_GET, 'id');
    if ($id <= 0) {
        json_err('id is required', 400);
    }
    if (count_of($pdo, 'SELECT COUNT(*) FROM customer WHERE customer_id = ?', [$id]) === 0) {
        json_err('Customer not found', 404);
    }
    if (count_of($pdo, 'SELECT COUNT(*) FROM delivery WHERE customer_id = ?', [$id]) > 0) {
        json_err('Customer has deliveries', 409);
    }
    try {
        $pdo->prepare('DELETE FROM customer WHERE customer_id = ?')->execute([$id]);
    } catch (PDOException $e) {
        if ($e->getCode() === '23000') {
            json_err('Customer has deliveries', 409);
        }
        throw $e;
    }
    json_ok(['ok' => true]);
}

json_err('Method not allowed', 405);
