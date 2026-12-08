<?php
declare(strict_types=1);
// =============================================================
// PMS Inventory Tracking & Delivery Monitoring System
// File: api/categories.php
// Description: Category master list with code prefix + description.
//   GET ?mode=options                 compact list for dropdowns
//   GET ?search=&page=&limit=         paginated list
//   POST {name, code_prefix?, description?}
//   PUT ?id=N {name, code_prefix?, description?}
//   DELETE ?id=N                      409 when the category has items
// =============================================================

require_once __DIR__ . '/_bootstrap.php';
require_login();

$pdo = db();
$method = $_SERVER['REQUEST_METHOD'];

const CATEGORY_COLUMNS = 'c.category_id, c.name, c.code_prefix, c.description,
       (SELECT COUNT(*) FROM item i WHERE i.category_id = c.category_id) AS item_count';

function category_out(array $r): array
{
    return [
        'category_id' => (int)$r['category_id'],
        'name'        => (string)$r['name'],
        'code_prefix' => (string)$r['code_prefix'],
        'description' => $r['description'] !== null && $r['description'] !== '' ? (string)$r['description'] : null,
        'item_count'  => (int)($r['item_count'] ?? 0),
    ];
}

/** Uppercase initials of the name ("School Supplies" -> "SS", "Electronics" -> "EL"). */
function derive_prefix(string $name): string
{
    $words = preg_split('/[^A-Za-z0-9]+/', strtoupper($name), -1, PREG_SPLIT_NO_EMPTY) ?: [];
    if (count($words) >= 2) {
        $p = '';
        foreach ($words as $w) {
            $p .= $w[0];
        }
        $p = substr($p, 0, 8);
    } elseif (count($words) === 1) {
        $p = substr($words[0], 0, 2);
    } else {
        $p = 'CT';
    }
    if (strlen($p) < 2) {
        $p = str_pad($p, 2, 'X');
    }
    return $p;
}

/** True when another category (other than $exceptId) already uses this prefix. */
function prefix_taken(PDO $pdo, string $prefix, int $exceptId = 0): bool
{
    return count_of($pdo, 'SELECT COUNT(*) FROM category WHERE code_prefix = ? AND category_id <> ?', [$prefix, $exceptId]) > 0;
}

/** First free prefix: base, base2, base3, ... (never longer than 10 chars). */
function unique_prefix(PDO $pdo, string $base, int $exceptId = 0): string
{
    if (!prefix_taken($pdo, $base, $exceptId)) {
        return $base;
    }
    for ($n = 2; $n < 1000; $n++) {
        $suffix = (string)$n;
        $candidate = substr($base, 0, 10 - strlen($suffix)) . $suffix;
        if (!prefix_taken($pdo, $candidate, $exceptId)) {
            return $candidate;
        }
    }
    json_err('Could not create a unique code prefix; please type one', 409);
}

/** Validated {name, code_prefix|null (auto), description|null}; exits with 400 on bad input. */
function category_input(array $b, bool $isUpdate): array
{
    $name = str_param($b, 'name');
    if ($name === '' || mb_strlen($name) > 50) {
        json_err('name is required (1-50 characters)', 400);
    }

    $prefix = null;
    $prefixGiven = array_key_exists('code_prefix', $b);
    if ($prefixGiven) {
        $prefix = strtoupper(str_param($b, 'code_prefix'));
        if ($prefix === '') {
            $prefix = null; // blank = derive automatically
        } elseif (preg_match('/^[A-Z0-9]{2,10}$/', $prefix) !== 1) {
            json_err('code_prefix must be 2-10 letters or digits (A-Z, 0-9)', 400);
        }
    }

    $descGiven = array_key_exists('description', $b);
    $description = $descGiven ? str_param($b, 'description') : '';
    if (mb_strlen($description) > 255) {
        json_err('description must be at most 255 characters', 400);
    }

    return [
        'name'         => $name,
        'prefix'       => $prefix,
        'prefix_given' => $prefixGiven,
        'description'  => $description === '' ? null : $description,
        'desc_given'   => $descGiven,
    ];
}

function category_by_id(PDO $pdo, int $id): ?array
{
    $st = $pdo->prepare('SELECT ' . CATEGORY_COLUMNS . ' FROM category c WHERE c.category_id = ?');
    $st->execute([$id]);
    $r = $st->fetch();
    return $r ? category_out($r) : null;
}

/* ---------- GET ---------- */
if ($method === 'GET') {
    $id = int_param($_GET, 'id');
    if ($id > 0) {
        $row = category_by_id($pdo, $id);
        if (!$row) {
            json_err('Category not found', 404);
        }
        json_ok($row);
    }

    if (str_param($_GET, 'mode') === 'options') {
        $rows = $pdo->query('SELECT ' . CATEGORY_COLUMNS . ' FROM category c ORDER BY c.name ASC')->fetchAll();
        json_ok(array_map('category_out', $rows));
    }

    $where = '';
    $args = [];
    $search = str_param($_GET, 'search');
    if ($search !== '') {
        $where = ' WHERE (c.name LIKE ? OR c.code_prefix LIKE ? OR c.description LIKE ?)';
        $like = like_pattern($search);
        $args = [$like, $like, $like];
    }
    $pg = pagination_params(20, 100);
    $total = count_of($pdo, 'SELECT COUNT(*) FROM category c' . $where, $args);
    $st = $pdo->prepare(
        'SELECT ' . CATEGORY_COLUMNS . ' FROM category c' . $where .
        ' ORDER BY c.name ASC LIMIT ' . $pg['limit'] . ' OFFSET ' . $pg['offset']
    );
    $st->execute($args);
    json_paginated(array_map('category_out', $st->fetchAll()), $total, $pg['page'], $pg['limit']);
}

/* ---------- POST ---------- */
if ($method === 'POST') {
    $in = category_input(body(), false);

    if (count_of($pdo, 'SELECT COUNT(*) FROM category WHERE name = ?', [$in['name']]) > 0) {
        json_err('Category name already exists', 409);
    }
    if ($in['prefix'] !== null) {
        if (prefix_taken($pdo, $in['prefix'])) {
            json_err('Code prefix already used by another category', 409);
        }
        $prefix = $in['prefix'];
    } else {
        $prefix = unique_prefix($pdo, derive_prefix($in['name']));
    }

    try {
        $st = $pdo->prepare('INSERT INTO category (name, code_prefix, description) VALUES (?, ?, ?)');
        $st->execute([$in['name'], $prefix, $in['description']]);
    } catch (PDOException $e) {
        if ($e->getCode() === '23000') {
            json_err('Category name or code prefix already exists', 409);
        }
        throw $e;
    }

    json_ok([
        'category_id' => (int)$pdo->lastInsertId(),
        'name'        => $in['name'],
        'code_prefix' => $prefix,
        'description' => $in['description'],
    ], 201);
}

/* ---------- PUT ---------- */
if ($method === 'PUT') {
    $id = int_param($_GET, 'id');
    if ($id <= 0) {
        json_err('id is required', 400);
    }
    $current = category_by_id($pdo, $id);
    if (!$current) {
        json_err('Category not found', 404);
    }
    $in = category_input(body(), true);

    if (count_of($pdo, 'SELECT COUNT(*) FROM category WHERE name = ? AND category_id <> ?', [$in['name'], $id]) > 0) {
        json_err('Category name already exists', 409);
    }
    if (!$in['prefix_given']) {
        $prefix = $current['code_prefix'];                       // not sent: keep
    } elseif ($in['prefix'] === null) {
        $prefix = unique_prefix($pdo, derive_prefix($in['name']), $id); // blank: derive
    } else {
        if (prefix_taken($pdo, $in['prefix'], $id)) {
            json_err('Code prefix already used by another category', 409);
        }
        $prefix = $in['prefix'];
    }
    $description = $in['desc_given'] ? $in['description'] : $current['description'];

    try {
        $st = $pdo->prepare('UPDATE category SET name = ?, code_prefix = ?, description = ? WHERE category_id = ?');
        $st->execute([$in['name'], $prefix, $description, $id]);
    } catch (PDOException $e) {
        if ($e->getCode() === '23000') {
            json_err('Category name or code prefix already exists', 409);
        }
        throw $e;
    }
    json_ok([
        'ok'          => true,
        'category_id' => $id,
        'name'        => $in['name'],
        'code_prefix' => $prefix,
        'description' => $description,
    ]);
}

/* ---------- DELETE ---------- */
if ($method === 'DELETE') {
    $id = int_param($_GET, 'id');
    if ($id <= 0) {
        json_err('id is required', 400);
    }
    if (count_of($pdo, 'SELECT COUNT(*) FROM category WHERE category_id = ?', [$id]) === 0) {
        json_err('Category not found', 404);
    }
    if (count_of($pdo, 'SELECT COUNT(*) FROM item WHERE category_id = ?', [$id]) > 0) {
        json_err('Category has items', 409);
    }
    try {
        $pdo->prepare('DELETE FROM category WHERE category_id = ?')->execute([$id]);
    } catch (PDOException $e) {
        if ($e->getCode() === '23000') {
            json_err('Category has items', 409);
        }
        throw $e;
    }
    json_ok(['ok' => true]);
}

json_err('Method not allowed', 405);
