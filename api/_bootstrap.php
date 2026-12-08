<?php
declare(strict_types=1);
require_once __DIR__ . '/../config/db.php';

if (session_status() !== PHP_SESSION_ACTIVE) {
    session_name('PMS_SESSION');
    session_set_cookie_params([
        'lifetime' => 0,
        'path'     => '/',
        'httponly' => true,
        'samesite' => 'Strict',   // cookie never sent on cross-site requests
    ]);
    session_start();
}

$__method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

/* Pre-flight / capability check: nothing to do, answer 204 with the allowed methods. */
if ($__method === 'OPTIONS') {
    header('Allow: GET, POST, PUT, DELETE, OPTIONS');
    http_response_code(204);
    exit;
}

/* CSRF guard: an HTML form on another site can send only urlencoded/multipart
   data, never application/json, so every state-changing POST and PUT must be JSON. */
if (($__method === 'POST' || $__method === 'PUT')
    && stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') !== 0) {
    http_response_code(415);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['error' => 'Requests must be sent as JSON']);
    exit;
}

if (!headers_sent()) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
}

/* ---------- JSON responders (shared contract) ---------- */

function json_ok($data = null, int $code = 200)
{
    http_response_code($code);
    echo json_encode($data ?? [], JSON_UNESCAPED_UNICODE);
    exit;
}

function json_err(string $message, int $code = 400, array $extra = [])
{
    http_response_code($code);
    echo json_encode(['error' => $message] + $extra, JSON_UNESCAPED_UNICODE);
    exit;
}

function require_login(): void
{
    if (empty($_SESSION['user_id'])) {
        json_err('Authentication required', 401);
    }
}

/* ---------- Input helpers ---------- */

/**
 * Decoded JSON request body (cached). An empty body is []; a non-empty body
 * that is not valid JSON (or is not an object/array) is rejected with 400.
 */
function body(): array
{
    static $cache = null;
    if ($cache !== null) {
        return $cache;
    }
    $raw = (string)file_get_contents('php://input');
    if (trim($raw) === '') {
        return $cache = [];
    }
    $json = json_decode($raw, true);
    if (json_last_error() !== JSON_ERROR_NONE || !is_array($json)) {
        json_err('Invalid JSON payload', 400);
    }
    return $cache = $json;
}

/**
 * Page / limit / offset from the query string.
 * page >= 1; limit clamped to 1..$maxLimit (default $defaultLimit).
 */
function pagination_params(int $defaultLimit = 20, int $maxLimit = 100): array
{
    $page = int_param($_GET, 'page', 1);
    $limit = int_param($_GET, 'limit', $defaultLimit);
    if ($page < 1) {
        $page = 1;
    }
    if ($limit < 1) {
        $limit = $defaultLimit;
    }
    if ($limit > $maxLimit) {
        $limit = $maxLimit;
    }
    return ['page' => $page, 'limit' => $limit, 'offset' => ($page - 1) * $limit];
}

/** Standard paginated envelope: {data: [...], pagination: {...}} (+ optional extra keys). */
function json_paginated(array $rows, int $total, int $page, int $limit, array $extra = []): void
{
    json_ok([
        'data'       => array_values($rows),
        'pagination' => pagination_meta($total, $page, $limit),
    ] + $extra);
}

/** The pagination block on its own (for responses whose rows live under another key). */
function pagination_meta(int $total, int $page, int $limit): array
{
    $limit = max(1, $limit);
    $totalPages = max(1, (int)ceil($total / $limit));
    return [
        'page'        => $page,
        'limit'       => $limit,
        'total'       => $total,
        'total_pages' => $totalPages,
        'has_prev'    => $page > 1,
        'has_next'    => $page < $totalPages,
    ];
}

/** Money: a number >= 0 with at most 2 decimal places (12, 12.5, 12.50). */
function valid_money($v): bool
{
    if (is_int($v) || is_float($v)) {
        if ($v < 0 || !is_finite((float)$v)) {
            return false;
        }
        // JSON numbers arrive as float: compare against their 2-decimal rounding
        return abs(round((float)$v, 2) - (float)$v) < 1e-9;
    }
    if (!is_string($v)) {
        return false;
    }
    return preg_match('/^\d+(\.\d{1,2})?$/', trim($v)) === 1;
}

/** LIKE pattern for a free-text search: escapes % and _ so they match literally. */
function like_pattern(string $s): string
{
    return '%' . addcslashes($s, '%_\\') . '%';
}

/** Cast the named keys of one row to int / float (null stays null). */
function cast_row(array $row, array $ints = [], array $floats = []): array
{
    foreach ($ints as $k) {
        if (array_key_exists($k, $row) && $row[$k] !== null) {
            $row[$k] = (int)$row[$k];
        }
    }
    foreach ($floats as $k) {
        if (array_key_exists($k, $row) && $row[$k] !== null) {
            $row[$k] = (float)$row[$k];
        }
    }
    return $row;
}

/** Optional from/to query filters, validated upfront: [from, to] ('' when absent). */
function date_range_params(): array
{
    $from = str_param($_GET, 'from');
    $to = str_param($_GET, 'to');
    if ($from !== '' && !valid_ymd($from)) {
        json_err('from must be YYYY-MM-DD', 400);
    }
    if ($to !== '' && !valid_ymd($to)) {
        json_err('to must be YYYY-MM-DD', 400);
    }
    if ($from !== '' && $to !== '' && $from > $to) {
        json_err('from must not be after to', 400);
    }
    return [$from, $to];
}

/** Run a COUNT(*) style statement and return the integer. */
function count_of(PDO $pdo, string $sql, array $args = []): int
{
    $st = $pdo->prepare($sql);
    $st->execute($args);
    return (int)$st->fetchColumn();
}

function int_param(array $src, string $key, int $default = 0): int
{
    $v = $src[$key] ?? $default;
    return ($v === '' || $v === null) ? $default : (int)$v;
}

function str_param(array $src, string $key, string $default = ''): string
{
    $v = $src[$key] ?? $default;
    return trim((string)$v);
}

/** True only for a real calendar date in YYYY-MM-DD form (rejects 2026-13-45). */
function valid_ymd(string $d): bool
{
    if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $d, $m)) {
        return false;
    }
    return checkdate((int)$m[2], (int)$m[3], (int)$m[1]);
}

/**
 * Convert a thrown PDOException into the right HTTP status:
 *  - SQLSTATE 45000 = SIGNAL from business-rule triggers  -> 409
 *  - SQLSTATE 23000 = integrity constraint (UNIQUE/FK)    -> 409
 *  - everything else                                       -> 500
 */
set_exception_handler(function (Throwable $e): void {
    $sqlstate = ($e instanceof PDOException) ? (string)($e->errorInfo[0] ?? $e->getCode()) : '';
    if ($sqlstate === '45000') {
        // Business-rule SIGNAL: show only the rule's own message
        json_err(db_error_text($e), 409);
    }
    if ($sqlstate === '23000') {
        json_err('This record conflicts with existing data (duplicate or still in use)', 409);
    }
    // Never leak SQL/table details to the browser; keep them in the PHP error log
    error_log('[PMS] ' . $e::class . ': ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    json_err('Server error. Please try again or contact the administrator.', 500);
});

/** Clean driver message (errorInfo[2]) without the "SQLSTATE[...]" prefix. */
function db_error_text(Throwable $e): string
{
    if ($e instanceof PDOException && !empty($e->errorInfo[2])) {
        return (string)$e->errorInfo[2];
    }
    return preg_replace('/^SQLSTATE\[\w+\]:.*?:\s*\d+\s*/', '', $e->getMessage()) ?? $e->getMessage();
}
