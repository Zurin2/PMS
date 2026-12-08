<?php
declare(strict_types=1);
// =============================================================
// PMS Inventory Tracking & Delivery Monitoring System
// File: api/adjustments.php
// Description: Stock adjustment endpoint. POST snapshots
// system_qty from v_item_stock before writing stock_adjustment.
// =============================================================

require_once __DIR__ . '/_bootstrap.php';
require_login();

$pdo = db();
$method = $_SERVER['REQUEST_METHOD'];

if ($method === 'GET') {
    $where = [];
    $params = [];

    $iid = int_param($_GET, 'item_id');
    if ($iid > 0) {
        $where[] = 'sa.item_id = ?';
        $params[] = $iid;
    }
    $from = str_param($_GET, 'from');
    if ($from !== '') {
        if (!valid_ymd($from)) {
            json_err('from must be YYYY-MM-DD', 400);
        }
        $where[] = 'sa.adjust_date >= ?';
        $params[] = $from;
    }
    $to = str_param($_GET, 'to');
    if ($to !== '') {
        if (!valid_ymd($to)) {
            json_err('to must be YYYY-MM-DD', 400);
        }
        $where[] = 'sa.adjust_date <= ?';
        $params[] = $to;
    }

    $sql = 'SELECT sa.adjustment_id, sa.item_id, i.item_code, i.name,
                   sa.adjust_date, sa.system_qty, sa.counted_qty,
                   (sa.counted_qty - sa.system_qty) AS variance, sa.reason
            FROM stock_adjustment sa
            JOIN item i ON i.item_id = sa.item_id';
    if ($where) {
        $sql .= ' WHERE ' . implode(' AND ', $where);
    }
    $sql .= ' ORDER BY sa.adjust_date DESC, sa.adjustment_id DESC';
    $st = $pdo->prepare($sql);
    $st->execute($params);
    json_ok($st->fetchAll());
}

if ($method === 'POST') {
    $b = body();

    $item_id = (int)($b['item_id'] ?? 0);
    $countedRaw = $b['counted_quantity'] ?? null;
    $adjust_date = str_param($b, 'adjust_date');
    $reason = str_param($b, 'reason');

    if ($item_id <= 0) {
        json_err('item_id is required', 400);
    }
    if (!is_numeric($countedRaw) || preg_match('/^\d+$/', (string)$countedRaw) !== 1) {
        json_err('counted_quantity must be a non-negative integer', 400);
    }
    if (!valid_ymd($adjust_date)) {
        json_err('adjust_date must be YYYY-MM-DD', 400);
    }
    $counted_quantity = (int)$countedRaw;

    $stItem = $pdo->prepare('SELECT 1 FROM item WHERE item_id = ?');
    $stItem->execute([$item_id]);
    if ($stItem->fetchColumn() === false) {
        json_err('Item not found', 404);
    }

    // System quantity as of the count date (not today), so backdated counts are correct
    $stBal = $pdo->prepare(
        'SELECT COALESCE(SUM(qty), 0) FROM v_stock_movement WHERE item_id = ? AND move_date <= ?'
    );
    $stBal->execute([$item_id, $adjust_date]);
    $system_qty = (int)$stBal->fetchColumn();

    // A shortage lowers every balance from that date on; refuse if one would go negative
    $variance = $counted_quantity - $system_qty;
    if ($variance < 0) {
        $stMin = $pdo->prepare('SELECT fn_min_balance_from(?, ?)');
        $stMin->execute([$item_id, $adjust_date]);
        if ((int)$stMin->fetchColumn() + $variance < 0) {
            json_err('This count would make later stock balances negative; check the count date', 409);
        }
    }

    $ins = $pdo->prepare(
        'INSERT INTO stock_adjustment (item_id, adjust_date, system_qty, counted_qty, reason)
         VALUES (?, ?, ?, ?, ?)'
    );
    $ins->execute([$item_id, $adjust_date, $system_qty, $counted_quantity, $reason ?: null]);

    json_ok(['adjustment_id' => (int)$pdo->lastInsertId()], 201);
}

json_err('Method not allowed', 405);
