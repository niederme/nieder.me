# Wishlist (`/wishlist/`)

A gift list shared by link. It's kept out of the nav, sitemap, and search (`noindex` meta tag plus an `X-Robots-Tag` header).

## How it works

Raindrop.io is the source of truth, so nothing is stored in this repo:

- **Wishlist** collection (`71964337`): wanted items.
- **Wishlist Bought** collection (`77608075`): bought items, shown dimmed at the bottom.

`wishlist/api.php` is a small PHP proxy that keeps the Raindrop token on the server:

- `GET api.php` lists both collections, cached for about 90 seconds.
- Pressing **I bought this** moves the item to Wishlist Bought and adds a line to its note, such as `Bought by Mom · 2026-12-01 · Bought via nieder.me/wishlist`.
- **Undo** moves the item back and removes that line. It only works from the browser that marked the item, within 24 hours, using a one-time token.

Each card also shows the item's Raindrop excerpt, cut to two lines, and a price when one is known:

- **The live store price wins over a single note price**, so a sale that ends shows the full price again. Note ranges and `$25+` (gift cards) always stay, and a note price is the fallback when the store page gives none. Type a note price anywhere in the note, for example `$89`, `$1,299.99`, `€45`, `£30`, `price: 120`, `$25+` or a range like `$25-$1,000` (ranges sort by their low end).
- **Otherwise the server reads the store page's own structured data:** JSON-LD `offers.price`, the `product:price:amount` / `og:price:amount` tags, or microdata `itemprop="price"`. While the page is open, it refreshes 4 pages at a time, at most once every 45 seconds site-wide, and caches each price in `prices.json` for a day. A failed fetch is retried after 6 hours. Amazon and some other shops block these requests, so those items show no price unless you put one in the note.

Any other text in the note, such as size or color, shows on the card as its own line, after the store description and just above the button. The price and the "Bought by…" line are taken out of it, and separate note lines are joined with " · ".

A **Sort** menu above the grid offers Featured (the default: hearted items first, then the collection's manual drag order in Raindrop), Newest first, Oldest first, Lowest price first, and Highest price first. Items without a price count as $0, bought items always stay at the bottom, and each visitor's choice is remembered in their own browser (`nieder.wishlist.sort`). The "Already bought" section starts collapsed; clicking its heading opens or closes it, and that choice is remembered too (`nieder.wishlist.boughtOpen`).

## Sale alerts

John gets private sale alerts in his Claude project, not on the page. The server keeps one store price a day per wanted item (120 days) in `prices.json`, including items with a note price, so a sale shows up and the page shows the current price.

- `api.php?refresh_prices=1&deep=1` fetches up to 15 stale prices in one call (20-second budget, same 45-second site-wide gap).
- `api.php?price_report=1` returns every wanted item's note price, store price, history, its *usual* price (the highest of the note price and the last 60 days of store prices), `drop_pct` from that, and `since`, the day the current low began. `sales` lists items at least 15% below usual.
- Each wanted card has a chart button at its bottom right (below 393px wide the grid goes to one column so both buttons keep their row). It opens a modal that graphs the item's daily store price with its usual and lowest price on a time axis of at least 30 days, so the first days fill in from the left, loaded from the price report on first open.
- A Claude scheduled task runs every 6 hours (1:23, 7:23, 1:23 PM, 7:23 PM ET), calls the deep refresh a few times, reads the report and posts in the project only when a sale is new or deeper than one already posted. Store pages are re-checked every 6 hours (3 hours after a failure), keeping one history point a day.
- Cards round prices to the nearest dollar; the history modal keeps cents.
- **Amazon:** with `canopy_api_key` in the config, Amazon items (amazon.com, a.co and amzn.to links; short links are resolved to the ASIN once) are priced through Canopy's `GET /api/amazon/product`, about once a day, capped at 300 lookups a calendar month (John chose daily: about 240 a month, roughly $1.40 past Canopy's 100 free at $0.01 each). Usage is in the report's `canopy` block. Without a key, Amazon pages are fetched directly as before, which Amazon usually blocks.

- **Browser backup:** stores that block the server (Shopify stores behind bot checks, SSENSE and the like) are read by a real browser on Niederstudio. `scripts/wishlist-prices/wishlist_prices.py` runs from a launchd job every 6 hours at :45 (12:45, 6:45), before each sale check, in Daily Milly's Playwright Chromium with its own profile (`~/.wishlist-prices/profile`). It reads the price report, opens each wanted item the server can't price (not Amazon, not gift cards), reads the Shopify product JSON, JSON-LD or price meta tags, and posts `{action: "prices", prices: [{link, amount, currency}]}` with the `X-Wishlist-Key` header set to `price_submit_key` from the config (the Mac keeps it in Keychain, service `nieder-wishlist-prices`). Those entries have source `browser`, and the server's own refresh leaves them alone for 3 days. Setup steps are at the top of the script.

A "How does this work?" section at the bottom of the page explains the setup for curious visitors in plain language. Keep it in sync if the Featured order, the undo window or the price sources change.

Moving an item between the collections by hand in Raindrop works too. The page picks up the change within about 90 seconds.

## Spam protection

- The page has a hidden honeypot field that real visitors never see.
- Every press needs a signed form token from the page load. A press within 2 seconds of loading is rejected.
- Rate limits: 6 presses per IP per 10 minutes, 20 per IP per day, and 40 site-wide per hour. IPs come from Cloudflare's `CF-Connecting-IP` header and are only stored as HMAC hashes.
- POSTs must be JSON from the site's own origin.
- Only items that are currently in the Wishlist collection can be moved. Nothing else in the Raindrop account is reachable.

## One-time server setup

The deploy does **not** ship the token. Do this once on the host:

1. In Raindrop, go to **Settings → Integrations → For Developers → Create new app**, open the app, and copy the **Test token**.
2. Over SSH, create `/home2/suckahs/nieder-private/wishlist-config.php`. That's next to `public_html`, so it's outside the web root and the deploy's `--delete` sync never touches it.

   ```php
   <?php
   return [
       'raindrop_token' => 'PASTE_TEST_TOKEN',
       'secret' => 'PASTE_A_LONG_RANDOM_STRING', // e.g. output of: openssl rand -hex 32
       // Optional: shared passphrase for "I bought this". Leave it out and the button stays open.
       // 'buy_passphrase' => 'blue whale',
       // Optional: Canopy API key (canopyapi.co) for Amazon prices. See "Sale alerts".
       // 'canopy_api_key' => 'PASTE_CANOPY_KEY',
       // Optional: key for prices sent by the Mac's browser check. See "Sale alerts".
       // 'price_submit_key' => 'PASTE_A_LONG_RANDOM_STRING',
       // Optional overrides:
       // 'wishlist_collection' => 71964337,
       // 'bought_collection' => 77608075,
   ];
   ```

3. Run `chmod 700 /home2/suckahs/nieder-private` and `chmod 600 /home2/suckahs/nieder-private/wishlist-config.php`.

**Passphrase:** with `buy_passphrase` set, anyone can still view the list, but "Mark as bought" asks for the passphrase and the server checks it. The match ignores case and extra spaces. Wrong guesses count against the same rate limits as presses. A correct passphrase is remembered in that browser's localStorage, so family only type it once. Undo needs no passphrase, because it already needs the buyer's own undo token. To change the passphrase, edit the config file; there's no deploy.

`api.php` finds this folder by walking up from its own location to `public_html`. Set the `WISHLIST_PRIVATE_DIR` environment variable to use a different folder (handy for local testing). Rate-limit and undo state goes in `nieder-private/wishlist-data/<hash>/`, with separate state for staging (`/2026`) and production.

**Note:** staging and production use the same Raindrop collections. A test press on staging moves the real item, so undo it afterward.

## Local preview

`make dev` serves static files only. To try the API locally, run PHP's built-in server with a private folder:

```sh
WISHLIST_PRIVATE_DIR=/tmp/nieder-private php -S 127.0.0.1:8001 -t .
```

## Editing

`wishlist/wishlist.css` and `wishlist/wishlist.js` aren't part of the deploy's automatic cache-busting. Bump the `?v=` in `wishlist/index.html` when you change them.
