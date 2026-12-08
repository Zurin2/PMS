<?php
declare(strict_types=1);
// =============================================================
// PMS Inventory Tracking & Delivery Monitoring System
// File: api/adjustments.php
// Description: Physical count adjustments (append-only: no PUT / DELETE,
// so every count stays in the audit trail).
//   GET ?action=balance&item_id=N&date=YYYY-MM-DD   system qty as of a date
//   GET ?item_id=&from=&to=&search=&page=&limit=    paginated history
//   POST {item_id, counted_quantity, adjust_date, reason?}
// =============================================================

require_once __DIR__ . '/_bootstrap.php';
require_login();

$pdo = db();
$method = $_SERVER['REQUEST_METHOD'];

/** Stock balance of an item at the end of a date (all movements on or before it). */
function balance_as_of(PDO $pdo, int $itemId, string $date): int
{
    return count_of(
        $pdo,
        'SELECT COALESCE(SUM(qty), 0) FROM v_stock_movement WHERE item_id = ? AND move_date <= ?',
        [$itemId, $date]
    );
}

if ($method === 'GET') {
    $action = str_param($_GET, 'action');
    if ($action === 'balance') {
        $iid = int_param($_GET, 'item_id');
        $date = str_param($_GET, 'date');
        if ($iid <= 0) {
            json_err('item_id is required', 400);
        }
        if (!valid_ymd($date)) {
            json_err('date must be YYYY-MM-DD', 400);
        }
        if (count_of($pdo, 'SELECT COUNT(*) FROM item WHERE item_id = ?', [$iid]) === 0) {
            json_err('Item not found', 404);
        }
        json_ok(['item_id' => $iid, 'adjust_date' => $date, 'system_qty' => balance_as_of($pdo, $iid, $date)]);
    }
    if ($action !== '') {
        json_err('Unknown action', 400);
    }

    $where = [];
    $args = [];
    $iid = int_param($_GET, 'item_id');
    if ($iid > 0) {
        $where[] = 'sa.item_id = ?';
        $args[] = $iid;
    }
    [$from, $to] = date_range_params();
    if ($from !== '') {
        $where[] = 'sa.adjust_date >= ?';
        $args[] = $from;
    }
    if ($to !== '') {
        $where[] = 'sa.adjust_date <= ?';
        $args[] = $to;
    }
    $search = str_param($_GET, 'search');
    if ($search !== '') {
        $where[] = '(i.item_code LIKE ? OR i.name LIKE ? OR sa.reason LIKE ?)';
        $like = like_pattern($search);
        array_push($args, $like, $like, $like);
    }
    $w = $where ? ' WHERE ' . implode(' AND ', $where) : '';
    $from_sql = ' FROM stock_adjustment sa JOIN item i ON i.item_id = sa.item_id';

    $pg = pagination_params(20, 100);
    $total = count_of($pdo, 'SELECT COUNT(*)' . $from_sql . $w, $args);
    $st = $pdo->prepare(
        'SELECT sa.adjustment_id, sa.item_id, i.item_code, i.name, i.unit,
                sa.adjust_date, sa.system_qty, sa.counted_qty,
                (CAST(sa.counted_qty AS SIGNED) - sa.system_qty) AS variance, sa.reason' . $from_sql . $w .
        ' ORDER BY sa.adjust_date DESC, sa.adjustment_id DESC LIMIT ' . $pg['limit'] . ' OFFSET ' . $pg['offset']
    );
    $st->execute($args);
    $rows = array_map(
        fn($r) => cast_row($r, ['adjustment_id', 'item_id', 'system_qty', 'counted_qty', 'variance']),
        $st->fetchAll()
    );
    json_paginated($rows, $total, $pg['page'], $pg['limit']);
}

if ($method === 'POST') {
    $b = body();

    $item_id = int_param($b, 'item_id');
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
    if (mb_strlen($reason) > 255) {
        json_err('reason must be at most 255 characters', 400);
    }
    $counted_quantity = (int)$countedRaw;

    try {
        $pdo->beginTransaction();
        // Lock the item so concurrent counts / deliveries of it serialize
        $st = $pdo->prepare('SELECT status FROM item WHERE item_id = ? FOR UPDATE');
        $st->execute([$item_id]);
        $status = $st->fetchColumn();
        if ($status === false) {
            $pdo->rollBack();
            json_err('Item not found', 404);
        }
        if ($status !== 'ACTIVE') {
            $pdo->rollBack();
            json_err('Item is archived; restore it before counting', 409);
        }

        // System quantity as of the count date (not today), so backdated counts are correct
        $system_qty = balance_as_of($pdo, $item_id, $adjust_date);

        // A shortage lowers every balance from that date on; refuse if one would go negative
        $variance = $counted_quantity - $system_qty;
        if ($variance < 0) {
            $st = $pdo->prepare('SELECT fn_min_balance_from(?, ?)');
            $st->execute([$item_id, $adjust_date]);
            if ((int)$st->fetchColumn() + $variance < 0) {
                $pdo->rollBack();
                json_err('This count would make later stock balances negative; check the count date', 409);
            }
        }

        $pdo->prepare(
            'INSERT INTO stock_adjustment (item_id, adjust_date, system_qty, counted_qty, reason)
             VALUES (?, ?, ?, ?, ?)'
        )->execute([$item_id, $adjust_date, $system_qty, $counted_quantity, $reason ?: null]); // fires trg_sa_audit
        $adjustment_id = (int)$pdo->lastInsertId();
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    json_ok([
        'adjustment_id' => $adjustment_id,
        'system_qty'    => $system_qty,
        'counted_qty'   => $counted_quantity,
        'variance'      => $variance,
    ], 201);
}

json_err('Method not allowed', 405);
