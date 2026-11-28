<?php
/**
 * Wishlist API for /wishlist/.
 *
 * Raindrop.io is the source of truth:
 *   - items in the "Wishlist" collection are still wanted
 *   - items in the "Wishlist Bought" collection are bought
 * "I bought this" moves an item from Wishlist to Wishlist Bought (and writes the
 * optional "from" name into the item's note); undo moves it back.
 *
 * The Raindrop token lives in a private config file outside public_html, never in
 * the repo. See wishlist/README.md for setup.
 *
 * Endpoints:
 *   GET  api.php                 -> { items: [...], formToken }
 *   POST api.php action=buy      -> { ok, item, undoToken, undoExpiresAt }
 *   POST api.php action=undo     -> { ok, item }
 *
 * Written for PHP 7.2+ so it runs on older shared hosting.
 */

declare(strict_types=1);

const WL_CACHE_TTL = 90;               // seconds to cache the Raindrop lists
const WL_UNDO_TTL = 86400;             // undo window: 24 hours
const WL_FORM_TOKEN_MIN_AGE = 2;       // seconds a page must be open before a press counts
const WL_FORM_TOKEN_MAX_AGE = 172800;  // form tokens expire after 48 hours
const WL_NAME_MAX = 60;
const WL_NOTE_MARKER = 'Bought via nieder.me/wishlist';

// Spam limits: [max actions, window in seconds]
const WL_LIMIT_IP_SHORT = [6, 600];    // 6 presses per IP per 10 minutes
const WL_LIMIT_IP_DAY = [20, 86400];   // 20 presses per IP per day
const WL_LIMIT_GLOBAL = [40, 3600];    // 40 presses site-wide per hour

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');
header('X-Content-Type-Options: nosniff');

function wl_respond(int $status, array $body): void
{
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function wl_fail(int $status, string $code, string $message): void
{
    wl_respond($status, ['ok' => false, 'error' => $code, 'message' => $message]);
}

/** Finds the private directory that sits next to public_html. */
function wl_private_dir(): string
{
    $env = getenv('WISHLIST_PRIVATE_DIR');
    if ($env) {
        return rtrim($env, '/');
    }
    $dir = __DIR__;
    while ($dir !== '/' && $dir !== '' && $dir !== '.') {
        if (basename($dir) === 'public_html') {
            return dirname($dir) . '/nieder-private';
        }
        $dir = dirname($dir);
    }
    // Not under public_html (for example a local preview): use a sibling of the site root.
    return dirname(__DIR__, 2) . '/nieder-private';
}

function wl_config(): array
{
    static $config = null;
    if ($config !== null) {
        return $config;
    }
    $path = wl_private_dir() . '/wishlist-config.php';
    if (!is_file($path)) {
        wl_fail(503, 'not_configured', 'The wishlist is not set up yet.');
    }
    $loaded = require $path;
    if (!is_array($loaded) || empty($loaded['raindrop_token']) || empty($loaded['secret'])) {
        wl_fail(503, 'not_configured', 'The wishlist is not set up yet.');
    }
    $config = array_merge([
        'wishlist_collection' => 71964337,
        'bought_collection' => 77608075,
        'api_base' => 'https://api.raindrop.io/rest/v1',
    ], $loaded);
    return $config;
}

/** Data dir per deployment, so staging (/2026) and production keep separate state. */
function wl_data_dir(): string
{
    $dir = wl_private_dir() . '/wishlist-data/' . substr(hash('sha256', __DIR__), 0, 12);
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        wl_fail(500, 'storage', 'Could not prepare storage.');
    }
    return $dir;
}

/**
 * Reads and rewrites a JSON state file under an exclusive lock.
 * $fn receives the decoded array by reference and returns any value.
 */
function wl_with_state(string $name, callable $fn)
{
    $path = wl_data_dir() . '/' . $name . '.json';
    $fh = fopen($path, 'c+');
    if (!$fh) {
        wl_fail(500, 'storage', 'Could not open storage.');
    }
    flock($fh, LOCK_EX);
    $raw = stream_get_contents($fh);
    $state = $raw ? json_decode($raw, true) : [];
    if (!is_array($state)) {
        $state = [];
    }
    $result = $fn($state);
    ftruncate($fh, 0);
    rewind($fh);
    fwrite($fh, json_encode($state));
    fflush($fh);
    flock($fh, LOCK_UN);
    fclose($fh);
    return $result;
}

function wl_raindrop(string $method, string $path, ?array $body = null, bool $allowMissing = false): array
{
    $config = wl_config();
    $url = rtrim($config['api_base'], '/') . $path;
    $headers = [
        'Authorization: Bearer ' . $config['raindrop_token'],
        'Accept: application/json',
    ];
    $payload = null;
    if ($body !== null) {
        $payload = json_encode($body);
        $headers[] = 'Content-Type: application/json';
    }

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_TIMEOUT => 12,
        CURLOPT_CONNECTTIMEOUT => 5,
    ]);
    if ($payload !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);
    }
    $response = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    $decoded = is_string($response) ? json_decode($response, true) : null;
    if ($allowMissing && $status === 404) {
        return [];
    }
    if ($status < 200 || $status >= 300 || !is_array($decoded) || (isset($decoded['result']) && $decoded['result'] === false)) {
        error_log('wishlist: Raindrop ' . $method . ' ' . $path . ' failed with HTTP ' . $status);
        wl_fail(502, 'upstream', 'Raindrop did not respond. Try again in a minute.');
    }
    return $decoded;
}

function wl_fetch_collection(int $collectionId): array
{
    $items = [];
    for ($page = 0; $page < 10; $page++) {
        $data = wl_raindrop('GET', '/raindrops/' . $collectionId . '?perpage=50&sort=-created&page=' . $page);
        $batch = isset($data['items']) && is_array($data['items']) ? $data['items'] : [];
        $items = array_merge($items, $batch);
        if (count($batch) < 50) {
            break;
        }
    }
    return $items;
}

function wl_store_name(string $link, string $domain): string
{
    $host = strtolower((string) parse_url($link, PHP_URL_HOST));
    if ($host === '') {
        $host = strtolower($domain);
    }
    $host = preg_replace('/^(www|shop|store|m)\./', '', $host);
    $known = [
        'a.co' => 'Amazon',
        'amzn.to' => 'Amazon',
        'amzn.com' => 'Amazon',
        'etsy.me' => 'Etsy',
    ];
    if (isset($known[$host])) {
        return $known[$host];
    }
    if (preg_match('/(^|\.)amazon\.[a-z.]+$/', $host)) {
        return 'Amazon';
    }
    return $host;
}

/** Pulls "from" out of the bought line this API writes into a note. */
function wl_bought_from(string $note): ?string
{
    if (preg_match('/^Bought(?: by (.+?))? · \d{4}-\d{2}-\d{2} · ' . preg_quote(WL_NOTE_MARKER, '/') . '$/mu', $note, $m)) {
        return isset($m[1]) && $m[1] !== '' ? $m[1] : '';
    }
    return null;
}

function wl_strip_bought_line(string $note): string
{
    $lines = preg_split('/\r?\n/', $note);
    $kept = array_filter($lines, function ($line) {
        return strpos($line, WL_NOTE_MARKER) === false;
    });
    return trim(implode("\n", $kept));
}

function wl_public_item(array $raw, bool $bought): array
{
    $link = (string) ($raw['link'] ?? '');
    $cover = (string) ($raw['cover'] ?? '');
    if ($cover === '' && !empty($raw['media'][0]['link'])) {
        $cover = (string) $raw['media'][0]['link'];
    }
    if (strpos($cover, 'http://') === 0) {
        $cover = 'https://' . substr($cover, 7);
    }
    $from = $bought ? wl_bought_from((string) ($raw['note'] ?? '')) : null;
    return [
        'id' => (int) $raw['_id'],
        'title' => trim((string) ($raw['title'] ?? '')),
        'link' => $link,
        'image' => $cover,
        'store' => wl_store_name($link, (string) ($raw['domain'] ?? '')),
        'bought' => $bought,
        'from' => $from,
        'created' => (string) ($raw['created'] ?? ''),
    ];
}

function wl_cache_path(): string
{
    return wl_data_dir() . '/items-cache.json';
}

function wl_invalidate_cache(): void
{
    @unlink(wl_cache_path());
}

function wl_items(): array
{
    $cachePath = wl_cache_path();
    if (is_file($cachePath) && (time() - filemtime($cachePath)) < WL_CACHE_TTL) {
        $cached = json_decode((string) file_get_contents($cachePath), true);
        if (is_array($cached)) {
            return $cached;
        }
    }
    $config = wl_config();
    $items = [];
    foreach (wl_fetch_collection((int) $config['wishlist_collection']) as $raw) {
        $items[] = wl_public_item($raw, false);
    }
    foreach (wl_fetch_collection((int) $config['bought_collection']) as $raw) {
        $items[] = wl_public_item($raw, true);
    }
    file_put_contents($cachePath, json_encode($items), LOCK_EX);
    return $items;
}

function wl_client_ip(): string
{
    // Cloudflare fronts the site, so the visitor's address arrives in this header.
    if (!empty($_SERVER['HTTP_CF_CONNECTING_IP'])) {
        return (string) $_SERVER['HTTP_CF_CONNECTING_IP'];
    }
    return (string) ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0');
}

function wl_form_token(): string
{
    $ts = (string) time();
    return $ts . '.' . hash_hmac('sha256', 'form|' . $ts, wl_config()['secret']);
}

function wl_check_form_token(string $token, bool $checkMinAge): void
{
    $parts = explode('.', $token, 2);
    if (count($parts) !== 2 || !ctype_digit($parts[0])) {
        wl_fail(400, 'bad_token', 'Reload the page and try again.');
    }
    $expected = hash_hmac('sha256', 'form|' . $parts[0], wl_config()['secret']);
    if (!hash_equals($expected, $parts[1])) {
        wl_fail(400, 'bad_token', 'Reload the page and try again.');
    }
    $age = time() - (int) $parts[0];
    if ($checkMinAge && $age < WL_FORM_TOKEN_MIN_AGE) {
        wl_fail(429, 'too_fast', 'Give it a second and try again.');
    }
    if ($age > WL_FORM_TOKEN_MAX_AGE) {
        wl_fail(400, 'bad_token', 'This page is out of date. Reload and try again.');
    }
}

/** Records one press and rejects it if any limit is already used up. */
function wl_rate_limit(): void
{
    $ipKey = hash_hmac('sha256', wl_client_ip(), wl_config()['secret']);
    $now = time();
    $limited = wl_with_state('rate', function (array &$state) use ($ipKey, $now) {
        $longest = max(WL_LIMIT_IP_SHORT[1], WL_LIMIT_IP_DAY[1], WL_LIMIT_GLOBAL[1]);
        foreach ($state as $key => $stamps) {
            $state[$key] = array_values(array_filter((array) $stamps, function ($t) use ($now, $longest) {
                return $now - (int) $t < $longest;
            }));
            if (!$state[$key]) {
                unset($state[$key]);
            }
        }
        $count = function (array $stamps, int $window) use ($now) {
            return count(array_filter($stamps, function ($t) use ($now, $window) {
                return $now - (int) $t < $window;
            }));
        };
        $mine = $state[$ipKey] ?? [];
        $all = $state['_global'] ?? [];
        if ($count($mine, WL_LIMIT_IP_SHORT[1]) >= WL_LIMIT_IP_SHORT[0]
            || $count($mine, WL_LIMIT_IP_DAY[1]) >= WL_LIMIT_IP_DAY[0]
            || $count($all, WL_LIMIT_GLOBAL[1]) >= WL_LIMIT_GLOBAL[0]) {
            return true;
        }
        $mine[] = $now;
        $all[] = $now;
        $state[$ipKey] = $mine;
        $state['_global'] = $all;
        return false;
    });
    if ($limited) {
        wl_fail(429, 'rate_limited', 'Too many presses for now. Try again a bit later.');
    }
}

function wl_clean_name(string $name): string
{
    $name = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $name);
    $name = trim(preg_replace('/\s+/u', ' ', (string) $name));
    if (function_exists('mb_substr')) {
        return mb_substr($name, 0, WL_NAME_MAX);
    }
    return substr($name, 0, WL_NAME_MAX);
}

function wl_get_raindrop(int $id): array
{
    $data = wl_raindrop('GET', '/raindrop/' . $id, null, true);
    if (empty($data['item']) || !is_array($data['item'])) {
        wl_fail(404, 'not_found', 'That item is no longer on the list.');
    }
    return $data['item'];
}

function wl_collection_of(array $raw): int
{
    if (isset($raw['collection']['$id'])) {
        return (int) $raw['collection']['$id'];
    }
    return (int) ($raw['collectionId'] ?? 0);
}

function wl_buy(array $input): void
{
    $config = wl_config();
    $id = (int) ($input['id'] ?? 0);
    if ($id <= 0) {
        wl_fail(400, 'bad_request', 'Missing item.');
    }
    $name = wl_clean_name((string) ($input['from'] ?? ''));

    $raw = wl_get_raindrop($id);
    $collection = wl_collection_of($raw);
    if ($collection === (int) $config['bought_collection']) {
        wl_invalidate_cache();
        wl_fail(409, 'already_bought', 'Someone already marked this one as bought.');
    }
    // Only items on the wishlist can be moved; nothing else in the account is reachable.
    if ($collection !== (int) $config['wishlist_collection']) {
        wl_fail(404, 'not_found', 'That item is no longer on the list.');
    }

    wl_rate_limit();

    $line = 'Bought' . ($name !== '' ? ' by ' . $name : '') . ' · ' . gmdate('Y-m-d') . ' · ' . WL_NOTE_MARKER;
    $note = wl_strip_bought_line((string) ($raw['note'] ?? ''));
    $note = $note === '' ? $line : $note . "\n" . $line;

    $updated = wl_raindrop('PUT', '/raindrop/' . $id, [
        'collection' => ['$id' => (int) $config['bought_collection']],
        'note' => $note,
    ]);
    wl_invalidate_cache();

    $undoToken = bin2hex(random_bytes(16));
    $expires = time() + WL_UNDO_TTL;
    wl_with_state('undo', function (array &$state) use ($undoToken, $id, $expires) {
        $now = time();
        foreach ($state as $key => $entry) {
            if ((int) ($entry['exp'] ?? 0) < $now) {
                unset($state[$key]);
            }
        }
        $state[hash('sha256', $undoToken)] = ['id' => $id, 'exp' => $expires];
        return null;
    });

    $item = isset($updated['item']) && is_array($updated['item']) ? $updated['item'] : array_merge($raw, ['note' => $note]);
    wl_respond(200, [
        'ok' => true,
        'item' => wl_public_item($item, true),
        'undoToken' => $undoToken,
        'undoExpiresAt' => $expires,
    ]);
}

function wl_undo(array $input): void
{
    $config = wl_config();
    $id = (int) ($input['id'] ?? 0);
    $token = (string) ($input['undoToken'] ?? '');
    if ($id <= 0 || $token === '') {
        wl_fail(400, 'bad_request', 'Missing item.');
    }
    $tokenKey = hash('sha256', $token);
    $valid = wl_with_state('undo', function (array &$state) use ($tokenKey, $id) {
        $entry = $state[$tokenKey] ?? null;
        if (!$entry || (int) $entry['id'] !== $id || (int) $entry['exp'] < time()) {
            return false;
        }
        unset($state[$tokenKey]);
        return true;
    });
    if (!$valid) {
        wl_fail(403, 'undo_expired', 'This can no longer be undone from here.');
    }

    $raw = wl_get_raindrop($id);
    if (wl_collection_of($raw) !== (int) $config['bought_collection']) {
        wl_invalidate_cache();
        wl_fail(409, 'not_bought', 'This item is already back on the list.');
    }
    $note = wl_strip_bought_line((string) ($raw['note'] ?? ''));
    $updated = wl_raindrop('PUT', '/raindrop/' . $id, [
        'collection' => ['$id' => (int) $config['wishlist_collection']],
        'note' => $note,
    ]);
    wl_invalidate_cache();

    $item = isset($updated['item']) && is_array($updated['item']) ? $updated['item'] : array_merge($raw, ['note' => $note]);
    wl_respond(200, ['ok' => true, 'item' => wl_public_item($item, false)]);
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($method === 'GET') {
    wl_respond(200, ['ok' => true, 'items' => wl_items(), 'formToken' => wl_form_token()]);
}

if ($method !== 'POST') {
    header('Allow: GET, POST');
    wl_fail(405, 'method', 'Method not allowed.');
}

// Only accept JSON posts from this site's own pages.
$contentType = (string) ($_SERVER['CONTENT_TYPE'] ?? '');
if (stripos($contentType, 'application/json') !== 0) {
    wl_fail(415, 'bad_request', 'Expected JSON.');
}
$origin = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');
$host = strtolower(preg_replace('/:\d+$/', '', (string) ($_SERVER['HTTP_HOST'] ?? '')));
if ($origin !== '' && strtolower((string) parse_url($origin, PHP_URL_HOST)) !== $host) {
    wl_fail(403, 'forbidden', 'Not allowed.');
}

$raw = file_get_contents('php://input', false, null, 0, 4096);
$input = json_decode((string) $raw, true);
if (!is_array($input)) {
    wl_fail(400, 'bad_request', 'Expected JSON.');
}

// Honeypot: real visitors never see or fill this field.
if (!empty($input['website'])) {
    wl_respond(200, ['ok' => true]);
}

$action = (string) ($input['action'] ?? '');
// Pressing "bought" within two seconds of loading the page is a bot tell; undo is exempt.
wl_check_form_token((string) ($input['formToken'] ?? ''), $action === 'buy');

if ($action === 'buy') {
    wl_buy($input);
}
if ($action === 'undo') {
    wl_undo($input);
}
wl_fail(400, 'bad_request', 'Unknown action.');
