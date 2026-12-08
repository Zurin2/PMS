<?php
declare(strict_types=1);
// =============================================================
// PMS Inventory Tracking & Delivery Monitoring System
// File: api/reports.php
// Description: Periodic reports.
//   ?report=matrix&from=&to=&search=&category=&page=&limit=   per-item movement
//        matrix (v_stock_movement), paginated, with full-period totals;
//        limit=all returns every row (for printing)
//   ?report=summary&from=&to=   period aggregates (DELIVERED counts; cancelled apart)
//   ?report=revenue&from=&to=   monthly revenue / collected / deliveries (v_monthly_summary)
// =============================================================

require_once __DIR__ . '/_bootstrap.php';
require_login();

$pdo = db();

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    json_err('Method not allowed', 405);
}

$report = strtolower(str_param($_GET, 'report'));
$from = str_param($_GET, 'from');
$to = str_param($_GET, 'to');

if (!in_array($report, ['matrix', 'summary', 'revenue'], true)) {
    json_err('report must be matrix, summary or revenue', 400);
}
if ($from === '' || $to === '') {
    json_err('from and to are required (YYYY-MM-DD)', 400);
}
if (!valid_ymd($from) || !valid_ymd($to)) {
    json_err('from and to must be YYYY-MM-DD', 400);
}
if ($from > $to) {
    json_err('from must not be after to', 400);
}

/* ---------- ?report=matrix ---------- */

if ($report === 'matrix') {
    $where = [];
    $whereArgs = [];
    $search = str_param($_GET, 'search');
    if ($search !== '') {
        $where[] = '(i.item_code LIKE ? OR i.name LIKE ? OR c.name LIKE ? OR i.unit LIKE ?)';
        $like = like_pattern($search);
        array_push($whereArgs, $like, $like, $like, $like);
    }
    $category = str_param($_GET, 'category');
    if ($category !== '') {
        if (ctype_digit($category)) {
            $where[] = 'i.category_id = ?';
            $whereArgs[] = (int)$category;
        } else {
            $where[] = 'c.name = ?';
            $whereArgs[] = $category;
        }
    }
    $w = $where ? ' WHERE ' . implode(' AND ', $where) : '';

    // One row per item that has a balance or movement in the period
    $base = "SELECT i.item_id, i.item_code, i.name, c.name AS category, i.unit,
                    COALESCE(SUM(CASE WHEN m.move_date < ? THEN m.qty END), 0) AS beginning,
                    COALESCE(SUM(CASE WHEN m.move_date BETWEEN ? AND ? AND m.move_type = 'IN' THEN m.qty END), 0) AS in_qty,
                    COALESCE(SUM(CASE WHEN m.move_date BETWEEN ? AND ? AND m.move_type = 'OUT' THEN -m.qty END), 0) AS out_qty,
                    COALESCE(SUM(CASE WHEN m.move_date BETWEEN ? AND ? AND m.move_type = 'ADJ' THEN m.qty END), 0) AS adj
               FROM item i
               JOIN category c ON c.category_id = i.category_id
               LEFT JOIN v_stock_movement m ON m.item_id = i.item_id AND m.move_date <= ?"
           . $w .
           ' GROUP BY i.item_id, i.item_code, i.name, c.name, i.unit
             HAVING beginning <> 0 OR in_qty <> 0 OR out_qty <> 0 OR adj <> 0';
    $args = array_merge([$from, $from, $to, $from, $to, $from, $to, $to], $whereArgs);

    // Totals across ALL matching rows (not just the visible page)
    $st = $pdo->prepare(
        'SELECT COUNT(*) AS n, COALESCE(SUM(beginning), 0) AS beginning, COALESCE(SUM(in_qty), 0) AS in_qty,
                COALESCE(SUM(out_qty), 0) AS out_qty, COALESCE(SUM(adj), 0) AS adj
           FROM (' . $base . ') t'
    );
    $st->execute($args);
    $tot = $st->fetch();
    $totalRows = (int)$tot['n'];
    $totals = [
        'beginning' => (int)$tot['beginning'],
        'in_qty'    => (int)$tot['in_qty'],
        'out_qty'   => (int)$tot['out_qty'],
        'adj'       => (int)$tot['adj'],
    ];
    $totals['ending'] = $totals['beginning'] + $totals['in_qty'] - $totals['out_qty'] + $totals['adj'];

    $all = strtolower(str_param($_GET, 'limit')) === 'all';
    if ($all) {
        $pg = ['page' => 1, 'limit' => max(1, $totalRows), 'offset' => 0];
        $limitSql = '';
    } else {
        $pg = pagination_params(25, 200);
        $limitSql = ' LIMIT ' . $pg['limit'] . ' OFFSET ' . $pg['offset'];
    }
    $st = $pdo->prepare('SELECT * FROM (' . $base . ') t ORDER BY category ASC, name ASC, item_id ASC' . $limitSql);
    $st->execute($args);

    $rows = [];
    foreach ($st->fetchAll() as $r) {
        $beginning = (int)$r['beginning'];
        $in_qty = (int)$r['in_qty'];
        $out_qty = (int)$r['out_qty'];
        $adj = (int)$r['adj'];
        $rows[] = [
            'item_id'   => (int)$r['item_id'],
            'item_code' => $r['item_code'],
            'name'      => $r['name'],
            'category'  => $r['category'],
            'unit'      => $r['unit'],
            'beginning' => $beginning,
            'in_qty'    => $in_qty,
            'out_qty'   => $out_qty,
            'adj'       => $adj,
            'ending'    => $beginning + $in_qty - $out_qty + $adj,
        ];
    }
    json_paginated($rows, $totalRows, $pg['page'], $pg['limit'], ['totals' => $totals]);
}

/* ---------- ?report=summary ---------- */

if ($report === 'summary') {
    $rev = $pdo->prepare(
        "SELECT COALESCE(SUM(total_amount), 0) FROM v_delivery_balance
         WHERE status = 'DELIVERED' AND delivery_date BETWEEN ? AND ?"
    );
    $rev->execute([$from, $to]);
    $revenue = (float)$rev->fetchColumn();

    $col = $pdo->prepare('SELECT COALESCE(SUM(amount), 0) FROM payment WHERE payment_date BETWEEN ? AND ?');
    $col->execute([$from, $to]);
    $collected = (float)$col->fetchColumn();

    // Active orders only (matches revenue); cancellations are reported separately
    $cnt = $pdo->prepare(
        "SELECT COALESCE(SUM(status = 'DELIVERED'), 0), COALESCE(SUM(status = 'CANCELLED'), 0)
           FROM delivery WHERE delivery_date BETWEEN ? AND ?"
    );
    $cnt->execute([$from, $to]);
    [$deliveries_count, $cancelled_count] = array_map('intval', $cnt->fetch(PDO::FETCH_NUM));

    $out = $pdo->prepare(
        "SELECT COALESCE(SUM(di.quantity * di.unit_price), 0)
         FROM delivery_item di
         JOIN delivery d ON d.delivery_id = di.delivery_id
         WHERE d.status = 'DELIVERED' AND d.delivery_date BETWEEN ? AND ?"
    );
    $out->execute([$from, $to]);
    $outflow_value = (float)$out->fetchColumn();

    json_ok([
        'revenue'          => $revenue,
        'collected'        => $collected,
        'deliveries_count' => $deliveries_count,
        'cancelled_count'  => $cancelled_count,
        'outflow_value'    => $outflow_value,
    ]);
}

/* ---------- ?report=revenue (monthly series, gaps included) ---------- */

$yms = [];
$ym = substr($from, 0, 7);
$lastYm = substr($to, 0, 7);
while ($ym <= $lastYm) {
    $yms[] = $ym;
    $ym = date('Y-m', (int)strtotime($ym . '-01 +1 month'));
}

$st = $pdo->prepare(
    'SELECT ym, revenue, collected, delivered_count, deliveries_count
       FROM v_monthly_summary
      WHERE ym BETWEEN ? AND ?'
);
$st->execute([substr($from, 0, 7), substr($to, 0, 7)]);
$monthMap = [];
foreach ($st->fetchAll() as $r) {
    $monthMap[$r['ym']] = $r;
}

$rows = [];
foreach ($yms as $ymKey) {
    $rows[] = [
        'ym'               => $ymKey,
        'revenue'          => (float)($monthMap[$ymKey]['revenue'] ?? 0),
        'collected'        => (float)($monthMap[$ymKey]['collected'] ?? 0),
        'deliveries_count' => (int)($monthMap[$ymKey]['delivered_count'] ?? 0),
        'total_deliveries' => (int)($monthMap[$ymKey]['deliveries_count'] ?? 0),
    ];
}
json_ok($rows);
