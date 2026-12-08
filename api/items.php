<?php
declare(strict_types=1);
// =============================================================
// PMS Inventory Tracking & Delivery Monitoring System
// File: api/items.php
// Description: Item master list. Stock is always computed from the
// movement ledger (v_item_stock), never stored on item.
//   GET ?action=next_code&category_id=N   next automatic code
//   GET ?mode=options&status=ACTIVE       compact list for dropdowns
//   GET ?id=N                             one item + price/status history
//   GET ?search=&category=&status=&low_stock=&page=&limit=   paginated list
//   POST {category_id, item_code?, name, unit, unit_price, low_stock_level?}
//   PUT ?id=N  partial update (category_id, name, unit, unit_price, low_stock_level, status)
//   DELETE ?id=N  archives when the item has history, otherwise deletes
// =============================================================

require_once __DIR__ . '/_bootstrap.php';
require_login();

$pdo = db();
$method = $_SERVER['REQUEST_METHOD'];

const ITEM_INTS = ['item_id', 'category_id', 'low_stock_level', 'stock_on_hand'];
const ITEM_FLOATS = ['unit_price'];

function item_out(array $r): array
{
    return cast_row($r, ITEM_INTS, ITEM_FLOATS);
}

function category_exists(PDO $pdo, int $id): bool
{
    return count_of($pdo, 'SELECT COUNT(*) FROM category WHERE category_id = ?', [$id]) > 0;
}

/* ---------- GET ---------- */
if ($method === 'GET') {
    $action = str_param($_GET, 'action');

    /* Next automatic code for a category (preview only; the trigger assigns the real one). */
    if ($action === 'next_code') {
        $cid = int_param($_GET, 'category_id');
        if ($cid <= 0) {
            json_err('category_id is required', 400);
        }
        if (!category_exists($pdo, $cid)) {
            json_err('Category not found', 404);
        }
        $st = $pdo->prepare('SELECT fn_next_item_code(?)');
        $st->execute([$cid]);
        json_ok(['category_id' => $cid, 'next_code' => (string)$st->fetchColumn()]);
    }
    if ($action !== '') {
        json_err('Unknown action', 400);
    }

    $status = strtoupper(str_param($_GET, 'status'));
    if ($status !== '' && $status !== 'ACTIVE' && $status !== 'ARCHIVED') {
        json_err('Invalid status', 400);
    }

    /* Compact list for dropdowns */
    if (str_param($_GET, 'mode') === 'options') {
        $sql = 'SELECT item_id, category_id, item_code, name, category, unit, unit_price,
                       stock_on_hand, low_stock_level, status
                  FROM v_item_stock';
        $args = [];
        if ($status !== '') {
            $sql .= ' WHERE status = ?';
            $args[] = $status;
        }
        $st = $pdo->prepare($sql . ' ORDER BY name ASC');
        $st->execute($args);
        json_ok(array_map('item_out', $st->fetchAll()));
    }

    /* One item with its price and status history */
    $id = int_param($_GET, 'id');
    if ($id > 0) {
        $st = $pdo->prepare('SELECT * FROM v_item_stock WHERE item_id = ?');
        $st->execute([$id]);
        $item = $st->fetch();
        if (!$item) {
            json_err('Item not found', 404);
        }
        $item = item_out($item);

        $st = $pdo->prepare('SELECT effective_at, price FROM item_price_history WHERE item_id = ? ORDER BY effective_at DESC');
        $st->execute([$id]);
        $item['price_history'] = array_map(fn($r) => [
            'effective_at' => $r['effective_at'],
            'price'        => (float)$r['price'],
        ], $st->fetchAll());

        $st = $pdo->prepare(
            'SELECT log_id, old_status, new_status, changed_at FROM item_status_log
              WHERE item_id = ? ORDER BY changed_at DESC, log_id DESC'
        );
        $st->execute([$id]);
        $item['status_history'] = array_map(fn($r) => cast_row($r, ['log_id']), $st->fetchAll());
        json_ok($item);
    }

    /* Paginated, filtered list */
    $where = [];
    $args = [];

    $search = str_param($_GET, 'search');
    if ($search !== '') {
        $where[] = '(item_code LIKE ? OR name LIKE ? OR category LIKE ? OR unit LIKE ?)';
        $like = like_pattern($search);
        array_push($args, $like, $like, $like, $like);
    }
    $category = str_param($_GET, 'category');
    if ($category !== '') {
        if (ctype_digit($category)) {
            $where[] = 'category_id = ?';
            $args[] = (int)$category;
        } else {
            $where[] = 'category = ?';
            $args[] = $category;
        }
    }
    if ($status !== '') {
        $where[] = 'status = ?';
        $args[] = $status;
    }
    if (int_param($_GET, 'low_stock') === 1) {
        $where[] = 'stock_on_hand <= low_stock_level';
    }
    $w = $where ? ' WHERE ' . implode(' AND ', $where) : '';

    $pg = pagination_params(20, 100);
    $total = count_of($pdo, 'SELECT COUNT(*) FROM v_item_stock' . $w, $args);
    $st = $pdo->prepare(
        'SELECT * FROM v_item_stock' . $w . ' ORDER BY name ASC, item_id ASC LIMIT ' . $pg['limit'] . ' OFFSET ' . $pg['offset']
    );
    $st->execute($args);
    json_paginated(array_map('item_out', $st->fetchAll()), $total, $pg['page'], $pg['limit']);
}

/* ---------- POST ---------- */
if ($method === 'POST') {
    $b = body();
    $category_id = int_param($b, 'category_id');
    $item_code = strtoupper(str_param($b, 'item_code'));
    $name = str_param($b, 'name');
    $unit = str_param($b, 'unit');
    $unit_price = $b['unit_price'] ?? null;
    $low_stock_level = int_param($b, 'low_stock_level', 0);

    if ($category_id <= 0 || $name === '' || $unit === '') {
        json_err('category_id, name and unit are required', 400);
    }
    if (mb_strlen($name) > 120 || mb_strlen($unit) > 20) {
        json_err('name must be at most 120 and unit at most 20 characters', 400);
    }
    if ($item_code !== '' && preg_match('/^[A-Z0-9][A-Z0-9._\-]{0,29}$/', $item_code) !== 1) {
        json_err('item_code may use letters, digits, dot, dash or underscore (max 30)', 400);
    }
    if ($unit_price === null || $unit_price === '' || !valid_money($unit_price)) {
        json_err('unit_price must be a number >= 0 with at most 2 decimals', 400);
    }
    if ($low_stock_level < 0) {
        json_err('low_stock_level must be >= 0', 400);
    }

    try {
        $pdo->beginTransaction();
        // Lock the parent category row: concurrent inserts in one category
        // serialize here, so the trigger never hands out the same code twice.
        $st = $pdo->prepare('SELECT category_id FROM category WHERE category_id = ? FOR UPDATE');
        $st->execute([$category_id]);
        if ($st->fetchColumn() === false) {
            $pdo->rollBack();
            json_err('Category not found', 404);
        }
        $st = $pdo->prepare(
            "INSERT INTO item (category_id, item_code, name, unit, unit_price, low_stock_level, status)
             VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')"
        );
        // Blank item_code -> trg_item_auto_code fills <PREFIX>-<seq>
        $st->execute([$category_id, $item_code, $name, $unit, number_format((float)$unit_price, 2, '.', ''), $low_stock_level]);
        $item_id = (int)$pdo->lastInsertId();
        $st = $pdo->prepare('SELECT item_code FROM item WHERE item_id = ?');
        $st->execute([$item_id]);
        $stored = (string)$st->fetchColumn();
        $pdo->commit();
    } catch (PDOException $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        if ($e->getCode() === '23000') {
            json_err('Item code or name/unit already exists', 409);
        }
        throw $e;
    }

    json_ok(['item_id' => $item_id, 'item_code' => $stored], 201);
}

/* ---------- PUT ---------- */
if ($method === 'PUT') {
    $id = int_param($_GET, 'id');
    if ($id <= 0) {
        json_err('id is required', 400);
    }
    if (count_of($pdo, 'SELECT COUNT(*) FROM item WHERE item_id = ?', [$id]) === 0) {
        json_err('Item not found', 404);
    }

    $b = body();
    $sets = [];
    $args = [];

    if (array_key_exists('item_code', $b)) {
        json_err('item_code cannot be changed', 400);
    }
    if (array_key_exists('category_id', $b)) {
        $category_id = int_param($b, 'category_id');
        if ($category_id <= 0) {
            json_err('category_id must be a positive integer', 400);
        }
        if (!category_exists($pdo, $category_id)) {
            json_err('Category not found', 404);
        }
        $sets[] = 'category_id = ?';
        $args[] = $category_id;
    }
    if (array_key_exists('name', $b)) {
        $v = str_param($b, 'name');
        if ($v === '' || mb_strlen($v) > 120) {
            json_err('name must be 1-120 characters', 400);
        }
        $sets[] = 'name = ?';
        $args[] = $v;
    }
    if (array_key_exists('unit', $b)) {
        $v = str_param($b, 'unit');
        if ($v === '' || mb_strlen($v) > 20) {
            json_err('unit must be 1-20 characters', 400);
        }
        $sets[] = 'unit = ?';
        $args[] = $v;
    }
    if (array_key_exists('unit_price', $b)) {
        $p = $b['unit_price'];
        if ($p === null || $p === '' || !valid_money($p)) {
            json_err('unit_price must be a number >= 0 with at most 2 decimals', 400);
        }
        $sets[] = 'unit_price = ?';
        $args[] = number_format((float)$p, 2, '.', '');
    }
    if (array_key_exists('low_stock_level', $b)) {
        $lvl = int_param($b, 'low_stock_level', 0);
        if ($lvl < 0) {
            json_err('low_stock_level must be >= 0', 400);
        }
        $sets[] = 'low_stock_level = ?';
        $args[] = $lvl;
    }
    if (array_key_exists('status', $b)) {
        $status = strtoupper(str_param($b, 'status'));
        if ($status !== 'ACTIVE' && $status !== 'ARCHIVED') {
            json_err('status must be ACTIVE or ARCHIVED', 400);
        }
        $sets[] = 'status = ?';
        $args[] = $status;
    }

    if ($sets === []) {
        json_err('No valid fields to update', 400);
    }

    try {
        $args[] = $id;
        $pdo->prepare('UPDATE item SET ' . implode(', ', $sets) . ' WHERE item_id = ?')->execute($args);
    } catch (PDOException $e) {
        if ($e->getCode() === '23000') {
            json_err('Item code or name/unit already exists', 409);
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
    if (count_of($pdo, 'SELECT COUNT(*) FROM item WHERE item_id = ?', [$id]) === 0) {
        json_err('Item not found', 404);
    }

    $hasHistory = count_of(
        $pdo,
        'SELECT EXISTS(SELECT 1 FROM stock_in WHERE item_id = ?)
             OR EXISTS(SELECT 1 FROM delivery_item WHERE item_id = ?)
             OR EXISTS(SELECT 1 FROM stock_adjustment WHERE item_id = ?)',
        [$id, $id, $id]
    ) > 0;

    if ($hasHistory) {
        $pdo->prepare("UPDATE item SET status = 'ARCHIVED' WHERE item_id = ?")->execute([$id]);
        json_ok(['archived' => true]);
    }

    $pdo->prepare('DELETE FROM item WHERE item_id = ?')->execute([$id]);
    json_ok(['ok' => true]);
}

json_err('Method not allowed', 405);
