<?php
declare(strict_types=1);
// =============================================================
// PMS Inventory Tracking & Delivery Monitoring System
// File: api/stock_in.php
// Description: Goods received (stock in).
//   GET ?item_id=&from=&to=&search=&page=&limit=   paginated receipt log
//   POST bulk cart {date_received, remarks?, items:[{item_id, quantity, remarks?}]}
//   POST single    {item_id, quantity, date_received, remarks?}
//   PUT ?id=N {quantity?, date_received?, remarks?}  (never lets a balance go negative)
//   DELETE ?id=N   (trg_si_delete_guard -> 409 when stock would go negative)
// =============================================================

require_once __DIR__ . '/_bootstrap.php';
require_login();

$pdo = db();
$method = $_SERVER['REQUEST_METHOD'];

/** Positive whole number from JSON (int or digit string); null when invalid. */
function positive_int($v): ?int
{
    if (is_int($v)) {
        return $v > 0 ? $v : null;
    }
    if (is_string($v) && preg_match('/^\d+$/', trim($v)) === 1 && (int)$v > 0) {
        return (int)$v;
    }
    if (is_float($v) && floor($v) === $v && $v > 0) {
        return (int)$v;
    }
    return null;
}

function optional_remarks($v): ?string
{
    $s = trim((string)($v ?? ''));
    if (mb_strlen($s) > 255) {
        json_err('remarks must be at most 255 characters', 400);
    }
    return $s === '' ? null : $s;
}

function soh(PDO $pdo, int $itemId): int
{
    return count_of($pdo, 'SELECT stock_on_hand FROM v_item_stock WHERE item_id = ?', [$itemId]);
}

/* ---------- GET ---------- */
if ($method === 'GET') {
    $where = [];
    $args = [];

    $item_id = int_param($_GET, 'item_id');
    if ($item_id > 0) {
        $where[] = 'si.item_id = ?';
        $args[] = $item_id;
    }
    [$from, $to] = date_range_params();
    if ($from !== '') {
        $where[] = 'si.date_received >= ?';
        $args[] = $from;
    }
    if ($to !== '') {
        $where[] = 'si.date_received <= ?';
        $args[] = $to;
    }
    $search = str_param($_GET, 'search');
    if ($search !== '') {
        $where[] = '(i.item_code LIKE ? OR i.name LIKE ? OR c.name LIKE ? OR si.remarks LIKE ?)';
        $like = like_pattern($search);
        array_push($args, $like, $like, $like, $like);
    }
    $w = $where ? ' WHERE ' . implode(' AND ', $where) : '';
    $from_sql = ' FROM stock_in si
                  JOIN item i ON i.item_id = si.item_id
                  JOIN category c ON c.category_id = i.category_id';

    $pg = pagination_params(20, 100);
    $total = count_of($pdo, 'SELECT COUNT(*)' . $from_sql . $w, $args);
    $st = $pdo->prepare(
        'SELECT si.stock_in_id, si.item_id, i.item_code, i.name, i.unit, c.name AS category,
                si.quantity, si.date_received, si.remarks' . $from_sql . $w .
        ' ORDER BY si.date_received DESC, si.stock_in_id DESC LIMIT ' . $pg['limit'] . ' OFFSET ' . $pg['offset']
    );
    $st->execute($args);
    $rows = array_map(fn($r) => cast_row($r, ['stock_in_id', 'item_id', 'quantity']), $st->fetchAll());
    json_paginated($rows, $total, $pg['page'], $pg['limit']);
}

/* ---------- POST ---------- */
if ($method === 'POST') {
    $b = body();
    $date_received = str_param($b, 'date_received');
    if (!valid_ymd($date_received)) {
        json_err('date_received must be a YYYY-MM-DD date', 400);
    }
    $sharedRemarks = optional_remarks($b['remarks'] ?? null);
    $bulk = array_key_exists('items', $b);

    // Normalize both payload shapes into one list of lines
    if ($bulk) {
        if (!is_array($b['items']) || count($b['items']) === 0) {
            json_err('items must be a non-empty list', 400);
        }
        if (count($b['items']) > 200) {
            json_err('At most 200 items can be received at once', 400);
        }
        $rawLines = array_values($b['items']);
    } else {
        $rawLines = [['item_id' => $b['item_id'] ?? null, 'quantity' => $b['quantity'] ?? null]];
    }

    $lines = [];
    $seen = [];
    foreach ($rawLines as $n => $r) {
        if (!is_array($r)) {
            json_err('items[] entries must be objects', 400);
        }
        $iid = positive_int($r['item_id'] ?? null);
        $qty = positive_int($r['quantity'] ?? null);
        $label = $bulk ? 'items[' . $n . '].' : '';
        if ($iid === null) {
            json_err($label . 'item_id is required', 400);
        }
        if ($qty === null) {
            json_err($label . 'quantity must be a whole number greater than 0', 400);
        }
        if (isset($seen[$iid])) {
            json_err('Duplicate item_id in items[]: ' . $iid, 400);
        }
        $seen[$iid] = true;
        $lineRemarks = optional_remarks($r['remarks'] ?? null);
        $lines[] = ['item_id' => $iid, 'quantity' => $qty, 'remarks' => $lineRemarks ?? $sharedRemarks];
    }

    $ids = array_column($lines, 'item_id');
    $out = [];
    try {
        $pdo->beginTransaction();
        // Lock every item (ascending id order avoids deadlocks) and check it is ACTIVE
        $sorted = $ids;
        sort($sorted);
        $st = $pdo->prepare(
            'SELECT item_id, status FROM item WHERE item_id IN (' . implode(',', array_fill(0, count($sorted), '?')) . ')
              ORDER BY item_id FOR UPDATE'
        );
        $st->execute($sorted);
        $found = array_column($st->fetchAll(), 'status', 'item_id');
        foreach ($ids as $iid) {
            if (!isset($found[$iid])) {
                $pdo->rollBack();
                json_err('Item not found: ' . $iid, 404);
            }
            if ($found[$iid] !== 'ACTIVE') {
                $pdo->rollBack();
                json_err('Item ' . $iid . ' is archived; restore it before receiving stock', 409);
            }
        }

        $ins = $pdo->prepare('INSERT INTO stock_in (item_id, quantity, remarks, date_received) VALUES (?, ?, ?, ?)');
        foreach ($lines as $l) {
            $ins->execute([$l['item_id'], $l['quantity'], $l['remarks'], $date_received]); // fires trg_si_audit
            $out[] = ['stock_in_id' => (int)$pdo->lastInsertId(), 'item_id' => $l['item_id'], 'quantity' => $l['quantity']];
        }
        foreach ($out as &$o) {
            $o['stock_on_hand'] = soh($pdo, $o['item_id']);
        }
        unset($o);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    if (!$bulk) {
        json_ok(['stock_in_id' => $out[0]['stock_in_id'], 'stock_on_hand' => $out[0]['stock_on_hand']], 201);
    }
    json_ok([
        'count'        => count($out),
        'stock_in_ids' => array_column($out, 'stock_in_id'),
        'items'        => $out,
    ], 201);
}

/* ---------- PUT ---------- */
if ($method === 'PUT') {
    $id = int_param($_GET, 'id');
    if ($id <= 0) {
        json_err('id is required', 400);
    }
    $b = body();
    if (array_key_exists('item_id', $b)) {
        json_err('item_id cannot be changed; delete the receipt and record a new one', 400);
    }

    $st = $pdo->prepare('SELECT stock_in_id, item_id, quantity, date_received, remarks FROM stock_in WHERE stock_in_id = ?');
    $st->execute([$id]);
    $cur = $st->fetch();
    if (!$cur) {
        json_err('Stock-in receipt not found', 404);
    }

    $qty = (int)$cur['quantity'];
    $date = (string)$cur['date_received'];
    $remarks = $cur['remarks'];
    $changed = false;
    if (array_key_exists('quantity', $b)) {
        $q = positive_int($b['quantity']);
        if ($q === null) {
            json_err('quantity must be a whole number greater than 0', 400);
        }
        $qty = $q;
        $changed = true;
    }
    if (array_key_exists('date_received', $b)) {
        $d = str_param($b, 'date_received');
        if (!valid_ymd($d)) {
            json_err('date_received must be a YYYY-MM-DD date', 400);
        }
        $date = $d;
        $changed = true;
    }
    if (array_key_exists('remarks', $b)) {
        $remarks = optional_remarks($b['remarks']);
        $changed = true;
    }
    if (!$changed) {
        json_err('No valid fields to update', 400);
    }

    $itemId = (int)$cur['item_id'];
    $checkFrom = min($date, (string)$cur['date_received']);
    try {
        $pdo->beginTransaction();
        $pdo->prepare('SELECT item_id FROM item WHERE item_id = ? FOR UPDATE')->execute([$itemId]);
        $pdo->prepare('UPDATE stock_in SET quantity = ?, date_received = ?, remarks = ? WHERE stock_in_id = ?')
            ->execute([$qty, $date, $remarks, $id]);
        // Lowest balance from the earliest affected date onward must stay >= 0
        $st = $pdo->prepare('SELECT fn_min_balance_from(?, ?)');
        $st->execute([$itemId, $checkFrom]);
        if ((int)$st->fetchColumn() < 0) {
            $pdo->rollBack();
            json_err('This change would make stock go negative on a later date', 409);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
    json_ok(['ok' => true, 'stock_on_hand' => soh($pdo, $itemId)]);
}

/* ---------- DELETE ---------- */
if ($method === 'DELETE') {
    $id = int_param($_GET, 'id');
    if ($id <= 0) {
        json_err('id is required', 400);
    }
    if (count_of($pdo, 'SELECT COUNT(*) FROM stock_in WHERE stock_in_id = ?', [$id]) === 0) {
        json_err('Stock-in receipt not found', 404);
    }
    // trg_si_delete_guard SIGNALs 45000 when stock would go negative -> global handler maps to 409.
    $pdo->prepare('DELETE FROM stock_in WHERE stock_in_id = ?')->execute([$id]);
    json_ok(['ok' => true]);
}

json_err('Method not allowed', 405);
