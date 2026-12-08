<?php
declare(strict_types=1);
// =============================================================
// PMS Inventory Tracking & Delivery Monitoring System
// File: api/payments.php
// Description: Payment records (append-only: no PUT / DELETE, to keep
// the money trail auditable).
//   GET ?delivery_id=&customer_id=&method=&from=&to=&search=&page=&limit=
//   POST {delivery_id, amount, payment_date, method, reference_no?, remarks?}
//        -> delegates to sp_record_delivery_payment (FOR UPDATE lock + SIGNAL);
//           trg_payment_no_overpay remains the backstop.
// =============================================================

require_once __DIR__ . '/_bootstrap.php';
require_login();

$pdo = db();
$method = $_SERVER['REQUEST_METHOD'];

const PAYMENT_METHODS = ['CASH', 'CHECK', 'BANK TRANSFER', 'OTHER'];

if ($method === 'GET') {
    $where = [];
    $args = [];

    $did = int_param($_GET, 'delivery_id');
    if ($did > 0) {
        $where[] = 'p.delivery_id = ?';
        $args[] = $did;
    }
    $cid = int_param($_GET, 'customer_id');
    if ($cid > 0) {
        $where[] = 'd.customer_id = ?';
        $args[] = $cid;
    }
    $pm = strtoupper(str_param($_GET, 'method'));
    if ($pm !== '') {
        if (!in_array($pm, PAYMENT_METHODS, true)) {
            json_err('method must be CASH, CHECK, BANK TRANSFER or OTHER', 400);
        }
        $where[] = 'p.method = ?';
        $args[] = $pm;
    }
    [$from, $to] = date_range_params();
    if ($from !== '') {
        $where[] = 'p.payment_date >= ?';
        $args[] = $from;
    }
    if ($to !== '') {
        $where[] = 'p.payment_date <= ?';
        $args[] = $to;
    }
    $search = str_param($_GET, 'search');
    if ($search !== '') {
        $where[] = '(d.receipt_no LIKE ? OR c.name LIKE ? OR p.reference_no LIKE ? OR p.remarks LIKE ?)';
        $like = like_pattern($search);
        array_push($args, $like, $like, $like, $like);
    }
    $w = $where ? ' WHERE ' . implode(' AND ', $where) : '';
    $from_sql = ' FROM payment p
                  JOIN delivery d ON d.delivery_id = p.delivery_id
                  JOIN customer c ON c.customer_id = d.customer_id';

    $pg = pagination_params(20, 100);
    $total = count_of($pdo, 'SELECT COUNT(*)' . $from_sql . $w, $args);
    $st = $pdo->prepare(
        'SELECT p.payment_id, p.delivery_id, d.receipt_no, d.customer_id, c.name AS customer_name,
                p.payment_date, p.amount, p.method, p.reference_no, p.remarks' . $from_sql . $w .
        ' ORDER BY p.payment_date DESC, p.payment_id DESC LIMIT ' . $pg['limit'] . ' OFFSET ' . $pg['offset']
    );
    $st->execute($args);
    $rows = array_map(fn($r) => cast_row($r, ['payment_id', 'delivery_id', 'customer_id'], ['amount']), $st->fetchAll());
    json_paginated($rows, $total, $pg['page'], $pg['limit']);
}

if ($method === 'POST') {
    $b = body();

    $delivery_id = int_param($b, 'delivery_id');
    $amountRaw = $b['amount'] ?? null;
    $payment_date = str_param($b, 'payment_date');
    $method_pay = strtoupper(str_param($b, 'method', 'CASH'));
    $reference_no = str_param($b, 'reference_no');
    $remarks = str_param($b, 'remarks');

    if ($delivery_id <= 0) {
        json_err('delivery_id is required', 400);
    }
    if ($amountRaw === null || $amountRaw === '' || !valid_money($amountRaw) || (float)$amountRaw <= 0) {
        json_err('amount must be a number > 0 with at most 2 decimals', 400);
    }
    if (!valid_ymd($payment_date)) {
        json_err('payment_date must be YYYY-MM-DD', 400);
    }
    if (!in_array($method_pay, PAYMENT_METHODS, true)) {
        json_err('method must be CASH, CHECK, BANK TRANSFER or OTHER', 400);
    }
    if (mb_strlen($reference_no) > 60 || mb_strlen($remarks) > 255) {
        json_err('reference_no must be at most 60 and remarks at most 255 characters', 400);
    }
    // Exact 2-decimal string: the DECIMAL(12,2) procedure parameter never sees float noise
    $amount = number_format((float)$amountRaw, 2, '.', '');

    try {
        $st = $pdo->prepare('CALL sp_record_delivery_payment(?, ?, ?, ?, ?, ?)');
        $st->execute([$delivery_id, $payment_date, $amount, $method_pay, $reference_no ?: null, $remarks ?: null]);
        $res = $st->fetch(PDO::FETCH_ASSOC) ?: [];
        $st->closeCursor();
    } catch (PDOException $e) {
        if (($e->errorInfo[0] ?? '') === '45000') {
            // SIGNAL raised inside the procedure (and rolled back)
            $msg = db_error_text($e);
            json_err($msg, $msg === 'Delivery not found' ? 404 : 409);
        }
        throw $e;
    }

    json_ok([
        'payment_id'        => (int)($res['payment_id'] ?? 0),
        'remaining_balance' => (float)($res['remaining_balance'] ?? 0.0),
    ], 201);
}

json_err('Method not allowed', 405);
