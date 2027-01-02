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
 *     (needs "passphrase" when the config sets buy_passphrase; GET reports needsPassphrase)
 *   POST api.php action=undo     -> { ok, item }
 *   GET  api.php?refresh_prices=1        -> refreshes a few stale store prices
 *   GET  api.php?refresh_prices=1&deep=1 -> refreshes up to 15 in one call
 *   GET  api.php?price_report=1          -> store price history and drops, for sale alerts
 *   POST api.php action=prices   -> prices read by a real browser on John's Mac
 *     (needs the X-Wishlist-Key header to match price_submit_key in the config)
 *
 * Written for PHP 7.2+ so it runs on older shared hosting.
 */

declare(strict_types=1);

const WL_CACHE_TTL = 90;               // seconds to cache the Raindrop lists
const WL_UNDO_TTL = 86400;             // undo window: 24 hours
const WL_FORM_TOKEN_MIN_AGE = 2;       // seconds a page must be open before a press counts
const WL_FORM_TOKEN_MAX_AGE = 172800;  // form tokens expire after 48 hours
const WL_NAME_MAX = 60;
const WL_PRICE_TTL = 79200;            // re-check a store page's price once a day (22h, so the 5 AM run never skips a day)
const WL_PRICE_RETRY = 21600;          // after a failed fetch, wait 6 hours
const WL_PRICE_BATCH = 4;              // store pages fetched per refresh call
const WL_PRICE_REFRESH_GAP = 45;       // seconds between refresh calls site-wide
const WL_PRICE_DEEP_MAX = 15;          // store pages a deep refresh may fetch
const WL_PRICE_DEEP_BUDGET = 20;       // seconds a deep refresh may spend fetching
const WL_PRICE_HISTORY_DAYS = 120;     // daily price points kept per item
const WL_PRICE_USUAL_DAYS = 60;        // a drop is measured from the high of this window
const WL_ALERT_DROP = 15;              // percent below the usual price that counts as a sale
const WL_BROWSER_TTL = 259200;         // a price from the Mac's browser check stands for 3 days
const WL_AMAZON_TTL = 79200;           // Amazon prices (via Canopy) about once a day (22h, so a 6-hourly run never skips a day)
const WL_CANOPY_MONTHLY_CAP = 300;   // safety cap on paid Canopy lookups a month (about $2 past the free 100)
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
        'canopy_base' => 'https://rest.canopyapi.co',
    ], $loaded);
    return $config;
}

/** The shared passphrase for "I bought this", or '' when none is set (button stays open). */
function wl_passphrase(): string
{
    return trim((string) (wl_config()['buy_passphrase'] ?? ''));
}

/** Case- and spacing-insensitive, so "Blue Whale" and "blue  whale" both match. */
function wl_normalize_passphrase(string $value): string
{
    $value = trim(preg_replace('/\s+/u', ' ', $value) ?? '');
    return function_exists('mb_strtolower') ? mb_strtolower($value, 'UTF-8') : strtolower($value);
}

function wl_check_passphrase(string $given): void
{
    $expected = wl_passphrase();
    if ($expected === '') {
        return;
    }
    // Wrong guesses count against the same limits as presses, so it can't be brute-forced.
    wl_rate_limit();
    if (!hash_equals(wl_normalize_passphrase($expected), wl_normalize_passphrase(substr($given, 0, 200)))) {
        wl_fail(403, 'bad_passphrase', "That passphrase doesn't match. Ask John for it.");
    }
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
        // "-sort" is Raindrop's manual (drag) order; the page keeps that order as "rank".
        $data = wl_raindrop('GET', '/raindrops/' . $collectionId . '?perpage=50&sort=-sort&page=' . $page);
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

/** Shortens text to about $max characters on a word boundary. */
function wl_truncate(string $text, int $max): string
{
    $text = trim(preg_replace('/\s+/u', ' ', $text));
    $len = function_exists('mb_strlen') ? mb_strlen($text) : strlen($text);
    if ($len <= $max) {
        return $text;
    }
    $cut = function_exists('mb_substr') ? mb_substr($text, 0, $max) : substr($text, 0, $max);
    $space = strrpos($cut, ' ');
    if ($space !== false && $space > $max * 0.6) {
        $cut = substr($cut, 0, $space);
    }
    return rtrim($cut, " ,.;:-") . '…';
}

/**
 * Finds a price John typed into the Raindrop note, such as "$89", "$1,299.99",
 * "€45", "£30" or "price: 120". Returns "" when there isn't one.
 */
/**
 * Price patterns for notes: "$89", "$1,299.99", "€45", "$25+", "$25-$1,000",
 * and "price: 120".
 */
function wl_note_price_patterns(): array
{
    $num = '(?:\d{1,3}(?:,\d{3})*(?:\.\d{2})?|\d+(?:\.\d{2})?)(?!\d)';
    $range = '(?:\s?[-–—]\s?[$€£]?\s?' . $num . ')?\+?';
    return [
        'symbol' => '/(?:^|(?<=\s)|(?<=\())[$€£]\s?' . $num . $range . '/u',
        'label' => '/\bprice\s*[:=]\s*[$€£]?\s?' . $num . $range . '/iu',
    ];
}

function wl_tidy_price(string $price): string
{
    $price = preg_replace('/\s+/u', '', $price);
    $price = preg_replace('/[-—]/u', '–', (string) $price);
    // "€45–60" keeps its symbol on both ends: "€45–€60".
    if (preg_match('/^([$€£])([\d.,]+)–([\d.,]+)(\+?)$/u', (string) $price, $m)) {
        $price = $m[1] . $m[2] . '–' . $m[1] . $m[3] . $m[4];
    }
    return (string) $price;
}

function wl_note_price(string $note): string
{
    $note = wl_strip_bought_line($note);
    $patterns = wl_note_price_patterns();
    if (preg_match($patterns['symbol'], $note, $m)) {
        return wl_tidy_price($m[0]);
    }
    if (preg_match($patterns['label'], $note, $m)) {
        $value = preg_replace('/^price\s*[:=]\s*/iu', '', $m[0]);
        if (!preg_match('/^[$€£]/u', (string) $value)) {
            $value = '$' . $value;
        }
        return wl_tidy_price((string) $value);
    }
    return '';
}

/**
 * The note as gift-buyer details (size, color and so on), without the price
 * and the "Bought by…" line, which the card shows elsewhere.
 */
function wl_note_text(string $note): string
{
    $note = wl_strip_bought_line($note);
    $patterns = wl_note_price_patterns();
    $note = preg_replace($patterns['label'], '', $note);
    $note = preg_replace($patterns['symbol'], '', (string) $note);
    $parts = [];
    foreach (preg_split('/\r?\n/', (string) $note) as $line) {
        $line = trim(preg_replace('/\s+/u', ' ', $line));
        $line = preg_replace('/\(\s*\)/u', '', $line);
        $line = trim($line, " \t,;:-–—·|");
        if ($line !== '') {
            $parts[] = $line;
        }
    }
    return wl_truncate(implode(' · ', $parts), 160);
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
        'description' => wl_truncate((string) ($raw['excerpt'] ?? ''), 220),
        'price' => wl_note_price((string) ($raw['note'] ?? '')),
        'note' => wl_note_text((string) ($raw['note'] ?? '')),
        'created' => (string) ($raw['created'] ?? ''),
        // Hearted in Raindrop; these lead the Featured sort.
        'favorite' => !empty($raw['important']),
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
    foreach (wl_fetch_collection((int) $config['wishlist_collection']) as $rank => $raw) {
        $items[] = wl_public_item($raw, false) + ['rank' => $rank];
    }
    foreach (wl_fetch_collection((int) $config['bought_collection']) as $rank => $raw) {
        $items[] = wl_public_item($raw, true) + ['rank' => $rank];
    }
    file_put_contents($cachePath, json_encode($items), LOCK_EX);
    return $items;
}

// ---------------------------------------------------------------------------
// Store prices. Raindrop has no price field, so prices come from:
//   1. the product page's own structured data (JSON-LD, Open Graph or
//      schema.org microdata), fetched a few at a time and cached for a day.
// Many shops (Amazon especially) block automated requests; those items just
// show no price unless one is typed into the note. When the config has a
// canopy_api_key, Amazon prices come from the Canopy API instead, capped at
// WL_CANOPY_MONTHLY_CAP lookups a month.
//
// Store prices are also fetched for items with a note price. A live store
// price replaces a single note price on the page; note ranges and "$25+" stay. Each item keeps one price
// point a day, for the price report that feeds John's private sale alerts.
// ---------------------------------------------------------------------------

function wl_prices_path(): string
{
    return wl_data_dir() . '/prices.json';
}

function wl_read_prices(): array
{
    $path = wl_prices_path();
    if (!is_file($path)) {
        return [];
    }
    $data = json_decode((string) file_get_contents($path), true);
    return is_array($data) ? $data : [];
}

function wl_format_price(string $amount, string $currency): string
{
    $amount = str_replace(',', '', trim($amount));
    if (!preg_match('/^\d+(\.\d+)?$/', $amount) || (float) $amount <= 0) {
        return '';
    }
    $value = (float) $amount;
    $text = floor($value) == $value ? number_format($value, 0) : number_format($value, 2);
    $symbols = ['USD' => '$', 'EUR' => '€', 'GBP' => '£', 'CAD' => 'CA$', 'AUD' => 'A$', 'JPY' => '¥'];
    $currency = strtoupper(trim($currency));
    if ($currency === '' || $currency === 'USD') {
        return '$' . $text;
    }
    return isset($symbols[$currency]) ? $symbols[$currency] . $text : $currency . ' ' . $text;
}

/** Looks for a price in a product page's structured data. */
function wl_extract_price(string $html): string
{
    // JSON-LD Product / Offer blocks.
    if (preg_match_all('#<script[^>]+application/ld\+json[^>]*>(.*?)</script>#is', $html, $blocks)) {
        foreach ($blocks[1] as $json) {
            $found = wl_price_from_ld(json_decode(html_entity_decode(trim($json)), true));
            if ($found !== '') {
                return $found;
            }
        }
    }
    // Open Graph / Facebook product tags.
    $meta = [];
    if (preg_match_all('#<meta\s[^>]*>#i', $html, $tags)) {
        foreach ($tags[0] as $tag) {
            if (preg_match('#(?:property|name|itemprop)\s*=\s*["\']([^"\']+)["\']#i', $tag, $k)
                && preg_match('#content\s*=\s*["\']([^"\']*)["\']#i', $tag, $v)) {
                $meta[strtolower($k[1])] = html_entity_decode($v[1]);
            }
        }
    }
    foreach (['product:price:amount' => 'product:price:currency', 'og:price:amount' => 'og:price:currency', 'price' => 'pricecurrency'] as $amountKey => $currencyKey) {
        if (!empty($meta[$amountKey])) {
            $found = wl_format_price($meta[$amountKey], $meta[$currencyKey] ?? 'USD');
            if ($found !== '') {
                return $found;
            }
        }
    }
    return '';
}

function wl_price_from_ld($node, int $depth = 0): string
{
    if (!is_array($node) || $depth > 6) {
        return '';
    }
    if (isset($node['offers'])) {
        $offers = $node['offers'];
        $list = isset($offers['@type']) || isset($offers['price']) || isset($offers['lowPrice']) ? [$offers] : (array) $offers;
        foreach ($list as $offer) {
            if (!is_array($offer)) {
                continue;
            }
            $amount = $offer['price'] ?? $offer['lowPrice'] ?? ($offer['priceSpecification']['price'] ?? null);
            $currency = $offer['priceCurrency'] ?? ($offer['priceSpecification']['priceCurrency'] ?? 'USD');
            if ($amount !== null && !is_array($amount)) {
                $found = wl_format_price((string) $amount, (string) $currency);
                if ($found !== '') {
                    return $found;
                }
            }
        }
    }
    foreach ($node as $key => $child) {
        if (is_array($child) && $key !== 'offers') {
            $found = wl_price_from_ld($child, $depth + 1);
            if ($found !== '') {
                return $found;
            }
        }
    }
    return '';
}

function wl_fetch_page(string $url): string
{
    if (!preg_match('#^https?://#i', $url)) {
        return '';
    }
    $body = '';
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_MAXREDIRS => 5,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
        CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
        CURLOPT_TIMEOUT => 6,
        CURLOPT_CONNECTTIMEOUT => 3,
        CURLOPT_ENCODING => '',
        CURLOPT_HTTPHEADER => [
            'User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
            'Accept: text/html,application/xhtml+xml',
            'Accept-Language: en-US,en;q=0.9',
        ],
        // Stop reading after 2 MB; the structured data is near the top anyway.
        CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use (&$body) {
            $body .= $chunk;
            return strlen($body) > 2000000 ? 0 : strlen($chunk);
        },
    ]);
    curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return $status >= 200 && $status < 300 ? $body : '';
}

/** A plain amount from a single price such as "$1,299.99", or null for ranges and "$25+". */
function wl_price_amount(string $price): ?float
{
    if (!preg_match('/^(?:[A-Z]{2,3}\s?|CA\$|A\$|[$€£¥])?\s?([\d,]+(?:\.\d+)?)$/u', trim($price), $m)) {
        return null;
    }
    $value = (float) str_replace(',', '', $m[1]);
    return $value > 0 ? $value : null;
}

function wl_is_amazon(string $link): bool
{
    $host = strtolower((string) parse_url($link, PHP_URL_HOST));
    return (bool) preg_match('/(^|\.)amazon\.[a-z.]+$|^(www\.)?a\.co$|^(www\.)?amzn\.(to|com)$/', $host);
}

function wl_canopy_key(): string
{
    return trim((string) (wl_config()['canopy_api_key'] ?? ''));
}

/** Follows a short link (a.co, amzn.to) to the product page's address. */
function wl_resolve_url(string $url): string
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        // A GET that stops at the first body bytes: Amazon refuses HEAD, and
        // only the final address after the redirects is needed.
        CURLOPT_WRITEFUNCTION => function ($ch, $chunk) {
            return 0;
        },
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_MAXREDIRS => 5,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
        CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
        CURLOPT_TIMEOUT => 6,
        CURLOPT_CONNECTTIMEOUT => 3,
        CURLOPT_HTTPHEADER => ['User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'],
    ]);
    curl_exec($ch);
    $final = (string) curl_getinfo($ch, CURLINFO_EFFECTIVE_URL);
    curl_close($ch);
    return $final !== '' ? $final : $url;
}

function wl_amazon_asin(string $link): string
{
    $pattern = '#/(?:dp|gp/product|gp/aw/d|product)/([A-Z0-9]{10})(?:[/?&]|$)#i';
    if (preg_match($pattern, $link, $m)) {
        return strtoupper($m[1]);
    }
    if (preg_match($pattern, wl_resolve_url($link), $m)) {
        return strtoupper($m[1]);
    }
    return '';
}

/**
 * Looks up an Amazon price with the Canopy API. Every call counts against the
 * monthly cap, kept in $prices['_canopy']. Returns null when the cap is spent.
 */
function wl_canopy_price(string $asin, array &$prices): ?string
{
    $month = gmdate('Y-m');
    $usage = $prices['_canopy'] ?? [];
    if (($usage['month'] ?? '') !== $month) {
        $usage = ['month' => $month, 'count' => 0];
    }
    if ((int) $usage['count'] >= WL_CANOPY_MONTHLY_CAP) {
        return null;
    }
    $usage['count'] = (int) $usage['count'] + 1;
    $prices['_canopy'] = $usage;

    $ch = curl_init(rtrim((string) wl_config()['canopy_base'], '/') . '/api/amazon/product?' . http_build_query(['asin' => $asin, 'domain' => 'US']));
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 10,
        CURLOPT_CONNECTTIMEOUT => 4,
        CURLOPT_HTTPHEADER => ['API-KEY: ' . wl_canopy_key(), 'Accept: application/json'],
    ]);
    $body = (string) curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($status !== 200) {
        return '';
    }
    $price = json_decode($body, true)['data']['amazonProduct']['price'] ?? null;
    if (!is_array($price) || !isset($price['value'])) {
        return '';
    }
    return wl_format_price((string) $price['value'], (string) ($price['currency'] ?? 'USD'));
}

/** Fetches one item's store price and adds it to the item's daily history. */
function wl_price_entry(string $link, array $old, array &$prices): array
{
    $entry = ['source' => 'page'];
    if (wl_is_amazon($link) && wl_canopy_key() !== '') {
        $asin = (string) ($old['asin'] ?? '');
        if ($asin === '') {
            $asin = wl_amazon_asin($link);
        }
        $price = $asin !== '' ? wl_canopy_price($asin, $prices) : '';
        if ($price === null) {
            // Monthly cap spent: keep the last price and try again after the TTL.
            return ['at' => time()] + $old;
        }
        $entry = ['source' => 'canopy', 'asin' => $asin];
    } else {
        $price = wl_extract_price(wl_fetch_page($link));
    }

    return ['price' => $price, 'at' => time()] + $entry + ['history' => wl_add_history((array) ($old['history'] ?? []), $price)];
}

/** Adds today's point (one a day, the latest wins) and drops points past WL_PRICE_HISTORY_DAYS. */
function wl_add_history(array $history, string $price): array
{
    $amount = wl_price_amount($price);
    if ($amount === null) {
        return $history;
    }
    $day = gmdate('Y-m-d');
    $last = end($history);
    if ($last && $last[0] === $day) {
        array_pop($history);
    }
    $history[] = [$day, $amount];
    $cutoff = gmdate('Y-m-d', time() - WL_PRICE_HISTORY_DAYS * 86400);
    return array_values(array_filter($history, function ($point) use ($cutoff) {
        return $point[0] >= $cutoff;
    }));
}

/**
 * Saves prices that a real browser on John's Mac read from stores that block
 * this server. Only links on the wanted list are accepted. Those entries are
 * left alone by the server's own refresh for WL_BROWSER_TTL.
 */
function wl_submit_prices(array $input): void
{
    $key = trim((string) (wl_config()['price_submit_key'] ?? ''));
    $sent = (string) ($_SERVER['HTTP_X_WISHLIST_KEY'] ?? '');
    if ($key === '' || !hash_equals($key, $sent)) {
        wl_fail(403, 'forbidden', 'Not allowed.');
    }
    $wanted = [];
    foreach (wl_items() as $item) {
        if (!$item['bought']) {
            $wanted[$item['link']] = true;
        }
    }
    $lock = fopen(wl_data_dir() . '/prices.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX)) {
        wl_fail(503, 'busy', 'Try again.');
    }
    $prices = wl_read_prices();
    $saved = 0;
    foreach (array_slice((array) ($input['prices'] ?? []), 0, 40) as $row) {
        $link = (string) ($row['link'] ?? '');
        $amount = (string) ($row['amount'] ?? '');
        $currency = preg_match('/^[A-Za-z]{3}$/', (string) ($row['currency'] ?? '')) ? (string) $row['currency'] : 'USD';
        $price = wl_format_price($amount, $currency);
        if (!isset($wanted[$link]) || $price === '' || (float) $amount > 100000) {
            continue;
        }
        $old = (array) ($prices[$link] ?? []);
        $prices[$link] = ['price' => $price, 'at' => time(), 'source' => 'browser', 'history' => wl_add_history((array) ($old['history'] ?? []), $price)];
        $saved++;
    }
    if ($saved) {
        file_put_contents(wl_prices_path(), json_encode($prices), LOCK_EX);
    }
    flock($lock, LOCK_UN);
    fclose($lock);
    wl_respond(200, ['ok' => true, 'saved' => $saved]);
}

/**
 * Refreshes stale store prices. The page calls this in the background and
 * fetches a few; deep=1 (used by the daily sale check) fetches up to 15.
 */
function wl_refresh_prices(bool $deep = false): array
{
    $lockPath = wl_data_dir() . '/prices.lock';
    $lock = fopen($lockPath, 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
        return ['refreshed' => 0, 'busy' => true];
    }
    $prices = wl_read_prices();
    $now = time();
    if ($now - (int) ($prices['_last_run'] ?? 0) < WL_PRICE_REFRESH_GAP) {
        flock($lock, LOCK_UN);
        return ['refreshed' => 0, 'busy' => true];
    }
    $prices['_last_run'] = $now;
    file_put_contents(wl_prices_path(), json_encode($prices), LOCK_EX);

    $canopy = wl_canopy_key() !== '';
    $stale = [];
    foreach (wl_items() as $item) {
        if ($item['bought']) {
            continue; // bought items never need fetching
        }
        $entry = $prices[$item['link']] ?? null;
        $age = $entry ? $now - (int) $entry['at'] : PHP_INT_MAX;
        $ttl = $canopy && wl_is_amazon($item['link']) ? WL_AMAZON_TTL : WL_PRICE_TTL;
        if ($entry && ($entry['source'] ?? '') === 'browser') {
            $ttl = WL_BROWSER_TTL; // the Mac's browser check keeps this one fresh
        }
        if ($entry && ($entry['price'] ?? '') === '') {
            $ttl = min($ttl, WL_PRICE_RETRY);
        }
        if ($age >= $ttl) {
            $stale[] = $item['link'];
        }
    }
    $stale = array_values(array_unique($stale));
    $max = $deep ? WL_PRICE_DEEP_MAX : WL_PRICE_BATCH;
    $started = microtime(true);
    $done = 0;
    foreach ($stale as $link) {
        if ($done >= $max || ($deep && microtime(true) - $started > WL_PRICE_DEEP_BUDGET)) {
            break;
        }
        $prices[$link] = wl_price_entry($link, (array) ($prices[$link] ?? []), $prices);
        $done++;
    }
    if ($done) {
        file_put_contents(wl_prices_path(), json_encode($prices), LOCK_EX);
    }
    flock($lock, LOCK_UN);
    fclose($lock);
    return ['refreshed' => $done, 'remaining' => count($stale) - $done, 'busy' => false];
}

/**
 * Store price history for every wanted item, with drops measured from the
 * item's usual price: the highest of its note price and its store prices over
 * the last WL_PRICE_USUAL_DAYS days. "since" is the day the current low began,
 * so a daily check can tell a new sale from one it already reported.
 */
function wl_price_report(): array
{
    $prices = wl_read_prices();
    $cutoff = gmdate('Y-m-d', time() - WL_PRICE_USUAL_DAYS * 86400);
    $items = [];
    foreach (wl_items() as $item) {
        if ($item['bought']) {
            continue;
        }
        $entry = (array) ($prices[$item['link']] ?? []);
        $history = (array) ($entry['history'] ?? []);
        $current = wl_price_amount((string) ($entry['price'] ?? ''));
        $noteAmount = wl_price_amount((string) $item['price']);
        $window = [];
        foreach ($history as $point) {
            if ($point[0] >= $cutoff) {
                $window[] = (float) $point[1];
            }
        }
        if ($noteAmount !== null) {
            $window[] = $noteAmount;
        }
        $usual = $window ? max($window) : null;
        $drop = $current !== null && $usual !== null && $usual > $current
            ? round(($usual - $current) / $usual * 100, 1) : 0.0;
        $since = null;
        if ($current !== null) {
            for ($i = count($history) - 1; $i >= 0 && (float) $history[$i][1] <= $current * 1.005; $i--) {
                $since = $history[$i][0];
            }
        }
        $lowest = $history ? min(array_map(function ($p) { return (float) $p[1]; }, $history)) : null;
        $items[] = [
            'title' => $item['title'],
            'link' => $item['link'],
            'store' => $item['store'],
            'note_price' => $item['price'],
            'store_price' => (string) ($entry['price'] ?? ''),
            'source' => (string) ($entry['source'] ?? ''),
            'checked_at' => isset($entry['at']) ? gmdate('c', (int) $entry['at']) : null,
            'usual' => $usual,
            'current' => $current,
            'drop_pct' => $drop,
            'since' => $since,
            'lowest' => $lowest,
            'history' => $history,
        ];
    }
    $sales = array_values(array_filter($items, function ($i) {
        return $i['drop_pct'] >= WL_ALERT_DROP;
    }));
    $usage = $prices['_canopy'] ?? [];
    return [
        'ok' => true,
        'generated' => gmdate('c'),
        'threshold_pct' => WL_ALERT_DROP,
        'canopy' => [
            'configured' => wl_canopy_key() !== '',
            'used_this_month' => ($usage['month'] ?? '') === gmdate('Y-m') ? (int) $usage['count'] : 0,
            'monthly_cap' => WL_CANOPY_MONTHLY_CAP,
        ],
        'sales' => $sales,
        'items' => $items,
    ];
}

/**
 * Puts the live store price on each card. A store price replaces a single
 * typed note price (so a sale that ended shows the full price again), but
 * never a note range or "$25+", and the note price is the fallback whenever
 * the store page gives none.
 */
function wl_apply_prices(array $items): array
{
    $prices = wl_read_prices();
    foreach ($items as &$item) {
        $store = (string) ($prices[$item['link']]['price'] ?? '');
        $note = (string) ($item['price'] ?? '');
        if ($store !== '' && ($note === '' || wl_price_amount($note) !== null)) {
            $item['price'] = $store;
        }
    }
    unset($item);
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
    $guarded = wl_passphrase() !== '';
    wl_check_passphrase((string) ($input['passphrase'] ?? ''));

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

    if (!$guarded) {
        wl_rate_limit(); // guarded presses were already counted in wl_check_passphrase()
    }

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
        'item' => wl_apply_prices([wl_public_item($item, true)])[0],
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
    wl_respond(200, ['ok' => true, 'item' => wl_apply_prices([wl_public_item($item, false)])[0]]);
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($method === 'GET') {
    if (isset($_GET['refresh_prices'])) {
        wl_respond(200, ['ok' => true] + wl_refresh_prices(isset($_GET['deep'])));
    }
    if (isset($_GET['price_report'])) {
        wl_respond(200, wl_price_report());
    }
    wl_respond(200, ['ok' => true, 'items' => wl_apply_prices(wl_items()), 'formToken' => wl_form_token(), 'needsPassphrase' => wl_passphrase() !== '']);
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

$raw = file_get_contents('php://input', false, null, 0, 65536);
$input = json_decode((string) $raw, true);
if (!is_array($input)) {
    wl_fail(400, 'bad_request', 'Expected JSON.');
}

// Prices from the Mac's browser check: key-protected, no form token.
if ((string) ($input['action'] ?? '') === 'prices') {
    wl_submit_prices($input);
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
