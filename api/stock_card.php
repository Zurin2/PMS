<?php
declare(strict_types=1);
// =============================================================
// PMS Inventory Tracking & Delivery Monitoring System
// File: api/stock_card.php
// Description: Stock card (per-item ledger) from v_stock_movement.
//   GET                      item picker {items: [...]}
//   GET ?item_id=N&from=&to=&move_type=&search=&page=&limit=
//       -> {item, opening_balance, closing_balance, entries (newest first), pagination}
// Running balances are computed oldest-first, then shown newest-first.
// =============================================================

require_once __DIR__ . '/_bootstrap.php';
require_login();

$pdo = db();

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    json_err('Method not allowed', 405);
}

$item_id = int_param($_GET, 'item_id');

/* ---------- Item picker ---------- */
if ($item_id <= 0) {
    $rows = $pdo->query(
        "SELECT item_id, item_code, name, category, unit, stock_on_hand
           FROM v_item_stock
          WHERE status = 'ACTIVE'
          ORDER BY name ASC"
    )->fetchAll();
    json_ok(['items' => array_map(fn($r) => cast_row($r, ['item_id', 'stock_on_hand']), $rows)]);
}

/* ---------- Validate filters upfront ---------- */
[$from, $to] = date_range_params();
$moveType = strtoupper(str_param($_GET, 'move_type'));
if ($moveType !== '' && !in_array($moveType, ['IN', 'OUT', 'ADJ'], true)) {
    json_err('move_type must be IN, OUT or ADJ', 400);
}
$search = strtolower(str_param($_GET, 'search'));

$st = $pdo->prepare(
    'SELECT item_id, item_code, name, category, unit, COALESCE(stock_on_hand, 0) AS stock_on_hand
       FROM v_item_stock WHERE item_id = ?'
);
$st->execute([$item_id]);
$item = $st->fetch();
if (!$item) {
    json_err('Item not found', 404);
}
$item = cast_row($item, ['item_id', 'stock_on_hand']);

/* ---------- Opening balance (everything before `from`) ---------- */
$opening = 0;
if ($from !== '') {
    $opening = count_of(
        $pdo,
        'SELECT COALESCE(SUM(qty), 0) FROM v_stock_movement WHERE item_id = ? AND move_date < ?',
        [$item_id, $from]
    );
}

/* ---------- Movements in range, oldest first, running balance ---------- */
$sql = 'SELECT move_date, move_type, qty FROM v_stock_movement WHERE item_id = ?';
$args = [$item_id];
if ($from !== '') {
    $sql .= ' AND move_date >= ?';
    $args[] = $from;
}
if ($to !== '') {
    $sql .= ' AND move_date <= ?';
    $args[] = $to;
}
$sql .= " ORDER BY move_date ASC, FIELD(move_type, 'IN', 'OUT', 'ADJ')";
$st = $pdo->prepare($sql);
$st->execute($args);

$balance = $opening;
$entries = [];
foreach ($st->fetchAll() as $m) {
    $qty = (int)$m['qty'];
    $balance += $qty;
    $entries[] = [
        'move_date' => (string)$m['move_date'],
        'move_type' => (string)$m['move_type'],
        'qty'       => $qty,
        'qty_in'    => $qty > 0 ? $qty : 0,
        'qty_out'   => $qty < 0 ? -$qty : 0,
        'balance'   => $balance,
    ];
}
$closing = $balance;

/* ---------- Filters that do not change balances ---------- */
if ($moveType !== '' || $search !== '') {
    $entries = array_values(array_filter($entries, function (array $e) use ($moveType, $search): bool {
        if ($moveType !== '' && $e['move_type'] !== $moveType) {
            return false;
        }
        if ($search !== '') {
            $hay = strtolower($e['move_date'] . ' ' . $e['move_type'] . ' ' . $e['qty'] . ' ' . $e['balance']);
            return strpos($hay, $search) !== false;
        }
        return true;
    }));
}

/* ---------- Newest first, then paginate ---------- */
$entries = array_reverse($entries);
$pg = pagination_params(25, 100);
$total = count($entries);

json_ok([
    'item'            => $item,
    'opening_balance' => $opening,
    'closing_balance' => $closing,
    'entries'         => array_slice($entries, $pg['offset'], $pg['limit']),
    'pagination'      => pagination_meta($total, $pg['page'], $pg['limit']),
]);
