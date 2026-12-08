<?php
declare(strict_types=1);
// =============================================================
// PMS Inventory Tracking & Delivery Monitoring System
// File: api/deliveries.php
// Description: Delivery records endpoint (DIRECT & BIDDING types).
//   GET ?mode=options&unpaid=1   compact list for the Payments dropdown
//   GET ?status=&order_type=&customer_id=&from=&to=&unpaid=&search=&page=&limit=
//   GET ?id=N                    one delivery + subtype + items + payments
//   POST                         delivery + subtype + line items in ONE transaction
//                                (trg_di_stock_check SIGNAL 45000 rolls back on low stock)
//   PUT ?id=N {status: CANCELLED}   (trg_delivery_status_guard / trg_delivery_cancel_audit)
//   DELETE ?id=N                 only CANCELLED and unpaid deliveries
// =============================================================

require_once __DIR__ . '/_bootstrap.php';
require_login();

$pdo = db();
$method = $_SERVER['REQUEST_METHOD'];
$id = int_param($_GET, 'id');

const DELIVERY_INTS = ['delivery_id', 'customer_id', 'line_count'];
const DELIVERY_FLOATS = ['total_amount', 'total_paid', 'balance'];

/** Cast a v_delivery_detail row and add its payment status (PAID / PARTIAL / UNPAID). */
function delivery_out(array $r): array
{
    $r = cast_row($r, DELIVERY_INTS, DELIVERY_FLOATS);
    if (array_key_exists('balance', $r)) {
        $r['payment_status'] = $r['balance'] <= 0.004
            ? 'PAID'
            : (($r['total_paid'] ?? 0) > 0 ? 'PARTIAL' : 'UNPAID');
    }
    return $r;
}

/* ---------- GET ---------- */

if ($method === 'GET') {
    /* ---- one delivery ---- */
    if ($id > 0) {
        $st = $pdo->prepare('SELECT * FROM v_delivery_detail WHERE delivery_id = ?');
        $st->execute([$id]);
        $row = $st->fetch();
        if (!$row) {
            json_err('Delivery not found', 404);
        }
        $row = delivery_out($row);
        $row['subtype'] = $row['order_type'] === 'DIRECT'
            ? ['po_number' => $row['po_number'], 'po_date' => $row['po_date']]
            : ['bid_ref_no' => $row['bid_ref_no'], 'delivery_deadline' => $row['delivery_deadline']];

        $st = $pdo->prepare(
            'SELECT di.item_id, i.item_code, i.name, i.unit, di.quantity, di.unit_price,
                    di.quantity * di.unit_price AS line_total
               FROM delivery_item di
               JOIN item i ON i.item_id = di.item_id
              WHERE di.delivery_id = ?
              ORDER BY i.name, di.item_id'
        );
        $st->execute([$id]);
        $row['items'] = array_map(
            fn($r) => cast_row($r, ['item_id', 'quantity'], ['unit_price', 'line_total']),
            $st->fetchAll()
        );

        $st = $pdo->prepare(
            'SELECT payment_id, delivery_id, payment_date, amount, method, reference_no, remarks
               FROM payment WHERE delivery_id = ?
              ORDER BY payment_date, payment_id'
        );
        $st->execute([$id]);
        $row['payments'] = array_map(
            fn($r) => cast_row($r, ['payment_id', 'delivery_id'], ['amount']),
            $st->fetchAll()
        );
        json_ok($row);
    }

    /* ---- shared filters ---- */
    $where = [];
    $args = [];
    $status = strtoupper(str_param($_GET, 'status'));
    if ($status !== '') {
        if (!in_array($status, ['DELIVERED', 'CANCELLED'], true)) {
            json_err('Invalid status', 400);
        }
        $where[] = 'v.status = ?';
        $args[] = $status;
    }
    $order_type = strtoupper(str_param($_GET, 'order_type'));
    if ($order_type !== '') {
        if (!in_array($order_type, ['DIRECT', 'BIDDING'], true)) {
            json_err('Invalid order_type', 400);
        }
        $where[] = 'v.order_type = ?';
        $args[] = $order_type;
    }
    $cid = int_param($_GET, 'customer_id');
    if ($cid > 0) {
        $where[] = 'v.customer_id = ?';
        $args[] = $cid;
    }
    [$from, $to] = date_range_params();
    if ($from !== '') {
        $where[] = 'v.delivery_date >= ?';
        $args[] = $from;
    }
    if ($to !== '') {
        $where[] = 'v.delivery_date <= ?';
        $args[] = $to;
    }
    if (int_param($_GET, 'unpaid') === 1) {
        $where[] = 'v.balance > 0';
        $where[] = "v.status = 'DELIVERED'";
    }
    $search = str_param($_GET, 'search');
    if ($search !== '') {
        $where[] = '(v.receipt_no LIKE ? OR v.customer_name LIKE ? OR v.po_number LIKE ? OR v.bid_ref_no LIKE ?)';
        $like = like_pattern($search);
        array_push($args, $like, $like, $like, $like);
    }
    $w = $where ? ' WHERE ' . implode(' AND ', $where) : '';

    /* ---- compact list for dropdowns ---- */
    if (str_param($_GET, 'mode') === 'options') {
        $st = $pdo->prepare(
            'SELECT v.delivery_id, v.receipt_no, v.customer_id, v.customer_name, v.delivery_date,
                    v.order_type, v.status, v.total_amount, v.total_paid, v.balance
               FROM v_delivery_detail v' . $w . '
              ORDER BY v.delivery_date DESC, v.delivery_id DESC'
        );
        $st->execute($args);
        json_ok(array_map('delivery_out', $st->fetchAll()));
    }

    /* ---- paginated list ---- */
    $pg = pagination_params(20, 100);
    $total = count_of($pdo, 'SELECT COUNT(*) FROM v_delivery_detail v' . $w, $args);
    $st = $pdo->prepare(
        'SELECT * FROM v_delivery_detail v' . $w .
        ' ORDER BY v.delivery_date DESC, v.delivery_id DESC LIMIT ' . $pg['limit'] . ' OFFSET ' . $pg['offset']
    );
    $st->execute($args);
    json_paginated(array_map('delivery_out', $st->fetchAll()), $total, $pg['page'], $pg['limit']);
}

/* ---------- POST: create delivery (single transaction) ---------- */

if ($method === 'POST') {
    $b = body();

    $customer_id = int_param($b, 'customer_id');
    $delivery_date = str_param($b, 'delivery_date');
    $order_type = strtoupper(str_param($b, 'order_type'));

    if ($customer_id <= 0) {
        json_err('customer_id is required', 400);
    }
    if (!valid_ymd($delivery_date)) {
        json_err('delivery_date must be YYYY-MM-DD', 400);
    }
    if (!in_array($order_type, ['DIRECT', 'BIDDING'], true)) {
        json_err('order_type must be DIRECT or BIDDING', 400);
    }

    $po_number = str_param($b, 'po_number');
    $po_date = str_param($b, 'po_date');
    $bid_ref_no = str_param($b, 'bid_ref_no');
    $delivery_deadline = str_param($b, 'delivery_deadline');

    if ($order_type === 'DIRECT') {
        if ($po_number === '' || mb_strlen($po_number) > 40) {
            json_err('po_number is required for DIRECT orders (max 40 characters)', 400);
        }
        if (!valid_ymd($po_date)) {
            json_err('po_date must be YYYY-MM-DD for DIRECT orders', 400);
        }
    } else {
        if ($bid_ref_no === '' || mb_strlen($bid_ref_no) > 40) {
            json_err('bid_ref_no is required for BIDDING orders (max 40 characters)', 400);
        }
        if (!valid_ymd($delivery_deadline)) {
            json_err('delivery_deadline must be YYYY-MM-DD for BIDDING orders', 400);
        }
    }

    $items = $b['items'] ?? null;
    if (!is_array($items) || count($items) === 0) {
        json_err('At least one item is required', 400);
    }

    $lines = [];
    $seen = [];
    foreach (array_values($items) as $r) {
        if (!is_array($r)) {
            json_err('items[] entries must be objects', 400);
        }
        $item_id = (int)($r['item_id'] ?? 0);
        $qtyRaw = $r['quantity'] ?? null;
        $priceRaw = $r['unit_price'] ?? null;
        if ($item_id <= 0) {
            json_err('items[].item_id is required', 400);
        }
        if (!is_numeric($qtyRaw) || preg_match('/^\d+$/', (string)$qtyRaw) !== 1 || (int)$qtyRaw < 1) {
            json_err('items[].quantity must be a positive integer', 400);
        }
        if ($priceRaw === null || $priceRaw === '' || !valid_money($priceRaw)) {
            json_err('items[].unit_price must be a number >= 0 with at most 2 decimals', 400);
        }
        if (isset($seen[$item_id])) {
            json_err('Duplicate item_id in items[]: ' . $item_id, 400);
        }
        $seen[$item_id] = true;
        $lines[] = [$item_id, (int)$qtyRaw, number_format((float)$priceRaw, 2, '.', '')];
    }

    if (count_of($pdo, 'SELECT COUNT(*) FROM customer WHERE customer_id = ?', [$customer_id]) === 0) {
        json_err('Customer not found', 404);
    }

    $ids = array_column($lines, 0);
    $stItems = $pdo->prepare(
        'SELECT item_id, status FROM item WHERE item_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')'
    );
    $stItems->execute($ids);
    $found = array_column($stItems->fetchAll(), 'status', 'item_id');
    foreach ($ids as $iid) {
        if (!isset($found[$iid])) {
            json_err('Item not found: ' . $iid, 404);
        }
        if ($found[$iid] !== 'ACTIVE') {
            json_err('Item ' . $iid . ' is archived and cannot be delivered', 409);
        }
    }

    $custom_receipt = str_param($b, 'receipt_no');
    $delivery_id = 0;

    try {
        $pdo->beginTransaction();

        $insDelivery = $pdo->prepare(
            "INSERT INTO delivery (receipt_no, customer_id, delivery_date, order_type, status)
             VALUES (?, ?, ?, ?, 'DELIVERED')"
        );

        if ($custom_receipt !== '') {
            // caller supplied: rely on UNIQUE constraint (23000 -> 409 via handler)
            $insDelivery->execute([$custom_receipt, $customer_id, $delivery_date, $order_type]);
            $receipt_no = $custom_receipt;
        } else {
            // DR-{Y}-{seq:4}, seq = highest existing sequence that year + 1
            // (MAX, not COUNT: deletions must never cause a number to be reused)
            $year = substr($delivery_date, 0, 4);
            $stSeq = $pdo->prepare(
                "SELECT COALESCE(MAX(CAST(SUBSTRING_INDEX(receipt_no, '-', -1) AS UNSIGNED)), 0)
                   FROM delivery WHERE receipt_no LIKE ?"
            );
            $stSeq->execute(['DR-' . $year . '-%']);
            $seq = (int)$stSeq->fetchColumn() + 1;

            $receipt_no = '';
            $attempts = 0;
            while (true) {
                $receipt_no = sprintf('DR-%s-%04d', $year, $seq);
                try {
                    $insDelivery->execute([$receipt_no, $customer_id, $delivery_date, $order_type]);
                    break;
                } catch (PDOException $e) {
                    if ($e->getCode() === '23000' && $attempts < 5) {
                        $attempts++;
                        $seq++;
                        continue;
                    }
                    throw $e;
                }
            }
        }

        $delivery_id = (int)$pdo->lastInsertId();

        // subtype row — trg_bd_office_only rejects BIDDING for SCHOOL customers
        if ($order_type === 'DIRECT') {
            $pdo->prepare('INSERT INTO direct_delivery (delivery_id, po_number, po_date) VALUES (?, ?, ?)')
                ->execute([$delivery_id, $po_number, $po_date]);
        } else {
            $pdo->prepare('INSERT INTO bidding_delivery (delivery_id, bid_ref_no, delivery_deadline) VALUES (?, ?, ?)')
                ->execute([$delivery_id, $bid_ref_no, $delivery_deadline]);
        }

        // line items — trg_di_stock_check SIGNALs 45000 on insufficient stock; trg_di_audit logs STOCK_OUT
        $insItem = $pdo->prepare(
            'INSERT INTO delivery_item (delivery_id, item_id, quantity, unit_price) VALUES (?, ?, ?, ?)'
        );
        foreach ($lines as $line) {
            $insItem->execute([$delivery_id, $line[0], $line[1], $line[2]]);
        }

        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    // Proof of reduction: fresh stock straight from the ledger after commit
    $st = $pdo->prepare(
        'SELECT item_id, item_code, name, stock_on_hand FROM v_item_stock
          WHERE item_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')'
    );
    $st->execute($ids);
    $fresh = [];
    foreach ($st->fetchAll() as $r) {
        $fresh[(int)$r['item_id']] = $r;
    }
    $stock_updates = [];
    foreach ($lines as $line) {
        $f = $fresh[$line[0]];
        $stock_updates[] = [
            'item_id'         => $line[0],
            'item_code'       => (string)$f['item_code'],
            'name'            => (string)$f['name'],
            'delivered_qty'   => $line[1],
            'remaining_stock' => (int)$f['stock_on_hand'],
        ];
    }

    json_ok([
        'delivery_id'   => $delivery_id,
        'receipt_no'    => $receipt_no,
        'stock_updates' => $stock_updates,
    ], 201);
}

/* ---------- PUT: cancel (only while unpaid) ---------- */

if ($method === 'PUT') {
    if ($id <= 0) {
        json_err('id is required', 400);
    }
    $b = body();
    $status = strtoupper(str_param($b, 'status'));
    if ($status !== 'CANCELLED') {
        json_err('Only status CANCELLED is allowed', 400);
    }
    $st = $pdo->prepare('SELECT status FROM delivery WHERE delivery_id = ?');
    $st->execute([$id]);
    $cur = $st->fetchColumn();
    if ($cur === false) {
        json_err('Delivery not found', 404);
    }
    if ($cur === 'CANCELLED') {
        json_err('Delivery is already cancelled', 409);
    }
    // trg_delivery_status_guard -> 409 when payments exist
    $pdo->prepare("UPDATE delivery SET status = 'CANCELLED' WHERE delivery_id = ?")->execute([$id]);
    json_ok(['delivery_id' => $id, 'status' => 'CANCELLED']);
}

/* ---------- DELETE (only cancelled, unpaid deliveries) ---------- */

if ($method === 'DELETE') {
    if ($id <= 0) {
        json_err('id is required', 400);
    }
    $st = $pdo->prepare('SELECT status FROM delivery WHERE delivery_id = ?');
    $st->execute([$id]);
    $curStatus = $st->fetchColumn();
    if ($curStatus === false) {
        json_err('Delivery not found', 404);
    }
    // Deleting a DELIVERED row would silently return stock with no audit entry.
    // Cancel first (audited by trg_delivery_cancel_audit), then delete.
    if ($curStatus !== 'CANCELLED') {
        json_err('Cancel the delivery before deleting it', 409);
    }
    if (count_of($pdo, 'SELECT COUNT(*) FROM payment WHERE delivery_id = ?', [$id]) > 0) {
        json_err('Delivery has payments and cannot be deleted', 409);
    }
    $pdo->prepare('DELETE FROM delivery WHERE delivery_id = ?')->execute([$id]);
    json_ok(['ok' => true]);
}

json_err('Method not allowed', 405);
