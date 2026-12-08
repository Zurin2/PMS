<?php
declare(strict_types=1);
require_once __DIR__ . '/_bootstrap.php';

$method = $_SERVER['REQUEST_METHOD'];

if ($method === 'POST' && str_param($_GET, 'action') === 'logout') {
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $p = session_get_cookie_params();
        setcookie(session_name(), '', time() - 3600, $p['path'], $p['domain'], $p['secure'], $p['httponly']);
    }
    session_destroy();
    json_ok(['ok' => true]);
}

if ($method === 'POST') {
    $b = body();
    $username = str_param($b, 'username');
    $password = str_param($b, 'password');
    if ($username === '' || $password === '') {
        json_err('Username and password are required', 400);
    }

    // Throttle brute force: 5 failed attempts per IP locks login for 5 minutes.
    // Stored per IP in the temp dir so clearing cookies does not reset it.
    $lockFile = sys_get_temp_dir() . '/pms_login_' . md5($_SERVER['REMOTE_ADDR'] ?? 'cli') . '.json';
    $att = is_file($lockFile) ? (json_decode((string)file_get_contents($lockFile), true) ?: []) : [];
    $fails = (int)($att['fails'] ?? 0);
    $last = (int)($att['last'] ?? 0);
    if ($fails >= 5 && time() - $last < 300) {
        json_err('Too many failed attempts. Try again in a few minutes.', 429);
    }
    if (time() - $last >= 300) {
        $fails = 0;
    }

    $stmt = db()->prepare(
        'SELECT user_id, username, password_hash, full_name
           FROM user_account
          WHERE username = ?'
    );
    $stmt->execute([$username]);
    $user = $stmt->fetch();

    if (!$user || !password_verify($password, $user['password_hash'])) {
        file_put_contents($lockFile, json_encode(['fails' => $fails + 1, 'last' => time()]), LOCK_EX);
        json_err('Invalid credentials', 401);
    }
    if (is_file($lockFile)) {
        @unlink($lockFile);
    }

    // New session id on login prevents session fixation
    session_regenerate_id(true);
    $_SESSION['user_id'] = (int)$user['user_id'];
    $_SESSION['username'] = (string)$user['username'];
    $_SESSION['full_name'] = (string)$user['full_name'];

    json_ok([
        'user_id'   => (int)$user['user_id'],
        'username'  => (string)$user['username'],
        'full_name' => (string)$user['full_name'],
    ]);
}

if ($method === 'GET') {
    $action = str_param($_GET, 'action');

    if ($action === 'me') {
        if (empty($_SESSION['user_id'])) {
            json_err('Authentication required', 401);
        }
        $stmt = db()->prepare('SELECT user_id, username, full_name FROM user_account WHERE user_id = ?');
        $stmt->execute([(int)$_SESSION['user_id']]);
        $user = $stmt->fetch();
        if (!$user) {
            json_err('Authentication required', 401);
        }
        json_ok([
            'user_id'   => (int)$user['user_id'],
            'username'  => (string)$user['username'],
            'full_name' => (string)$user['full_name'],
        ]);
    }

    json_err('Unknown action', 400);
}

json_err('Method not allowed', 405);
