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

/* CSRF guard: an HTML form on another site can POST only urlencoded/multipart
   data, never application/json, so state-changing POSTs must be JSON. */
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST'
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

function body(): array
{
    $raw = file_get_contents('php://input');
    $json = json_decode($raw ?: '', true);
    return is_array($json) ? $json : [];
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
