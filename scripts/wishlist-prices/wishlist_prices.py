#!/usr/bin/env python3
"""Wishlist price check for Niederstudio, the backup for stores that block nieder.me's server.

Every morning at 4:45 a launchd job opens a normal Chromium window (the same Playwright Chromium that
Daily Milly uses), visits each wanted item whose store the server can't read, reads the
price from the page, closes the window and posts the prices to nieder.me/wishlist/api.php.
The server keeps those prices for 3 days and adds them to the price history, so the page,
the graphs and the sale alerts all pick them up.

Skipped: Amazon (priced through Canopy), gift cards, and anything the server already prices.

Install once (Terminal on Niederstudio). It reuses Daily Milly's Playwright venv:
    mkdir -p ~/.wishlist-prices && cp wishlist_prices.py ~/.wishlist-prices/
    security add-generic-password -s nieder-wishlist-prices -a niederstudio -w   # paste price_submit_key
    cp me.nieder.wishlist-prices.plist ~/Library/LaunchAgents/
    launchctl load ~/Library/LaunchAgents/me.nieder.wishlist-prices.plist

Run by hand:
    ~/.daily-milly-classroom/venv/bin/python ~/.wishlist-prices/wishlist_prices.py          # check and send
    ~/.daily-milly-classroom/venv/bin/python ~/.wishlist-prices/wishlist_prices.py --dry-run # check only
"""
import json, os, subprocess, sys, time, urllib.request
from urllib.parse import urlsplit, parse_qs

API = os.environ.get('WISHLIST_API', 'https://nieder.me/wishlist/api.php')
HOME = os.path.expanduser('~/.wishlist-prices')
PROFILE = os.path.join(HOME, 'profile')
LOG = os.path.join(HOME, 'last-run.json')
UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) nieder-wishlist-prices'

# Read in the page. Shopify stores answer /products/<handle>.js with the product as JSON
# (prices in cents); everything else usually has schema.org JSON-LD or price meta tags.
READ_PRICE = r"""
async () => {
  const num = v => { const n = parseFloat(String(v ?? '').replace(/[^0-9.]/g, '')); return n > 0 ? n : null; };
  const path = location.pathname.replace(/\/$/, '');
  if (/\/products\/[^/]+$/.test(path)) {
    try {
      const r = await fetch(path + '.js', {headers: {Accept: 'application/json'}});
      if (r.ok) {
        const p = await r.json();
        const want = new URLSearchParams(location.search).get('variant');
        const v = (p.variants || []).find(v => String(v.id) === want);
        const cents = v ? v.price : p.price;
        const cur = (window.Shopify && Shopify.currency && Shopify.currency.active) || 'USD';
        if (cents > 0) return {amount: cents / 100, currency: cur, how: 'shopify'};
      }
    } catch (e) {}
  }
  const offers = [];
  const walk = n => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    const t = [].concat(n['@type'] || []);
    if (t.includes('Offer') || t.includes('AggregateOffer')) offers.push(n);
    Object.values(n).forEach(walk);
  };
  document.querySelectorAll('script[type="application/ld+json"]').forEach(s => { try { walk(JSON.parse(s.textContent)); } catch (e) {} });
  for (const o of offers) {
    const a = num(o.price ?? o.lowPrice ?? (o.priceSpecification || {}).price);
    if (a) return {amount: a, currency: o.priceCurrency || 'USD', how: 'json-ld'};
  }
  const meta = n => document.querySelector(`meta[property="${n}"],meta[name="${n}"],meta[itemprop="${n}"]`)?.content;
  const a = num(meta('product:price:amount') || meta('og:price:amount') || meta('price'));
  if (a) return {amount: a, currency: meta('product:price:currency') || meta('og:price:currency') || meta('priceCurrency') || 'USD', how: 'meta'};
  return null;
}
"""


def key():
    return subprocess.run(['security', 'find-generic-password', '-s', 'nieder-wishlist-prices', '-a', 'niederstudio', '-w'],
                          capture_output=True, text=True, check=True).stdout.strip()


def http(url, body=None, headers=None):
    h = {'User-Agent': UA, 'Cookie': 'humans_21909=1', **(headers or {})}
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        h['Content-Type'] = 'application/json'
    with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=h), timeout=60) as r:
        return json.load(r)


def skip(item):
    host = urlsplit(item['link']).netloc.lower()
    if 'amazon.' in host or host in ('a.co', 'amzn.to', 'amzn.com'):
        return True  # Canopy prices these
    if 'gift' in item['link'].lower():
        return True  # gift cards have no single price
    # The server already reads this store: it has a price and didn't come from here.
    return bool(item.get('store_price')) and item.get('source') != 'browser'


def main():
    dry = '--dry-run' in sys.argv
    os.makedirs(HOME, exist_ok=True)
    report = http(API + '?price_report=1')
    todo = [i for i in report.get('items', []) if not skip(i)]
    results, misses = [], []
    if todo:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            ctx = p.chromium.launch_persistent_context(PROFILE, headless=False, no_viewport=True)
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            for item in todo:
                try:
                    page.goto(item['link'], wait_until='domcontentloaded', timeout=45000)
                    page.wait_for_timeout(4000)  # let a bot check or client-side render finish
                    found = page.evaluate(READ_PRICE)
                except Exception as e:
                    found, err = None, str(e).splitlines()[0]
                else:
                    err = 'no price on the page'
                if found:
                    results.append({'link': item['link'], 'amount': str(found['amount']), 'currency': found['currency']})
                    print(f"{item['title'][:50]:50}  {found['amount']:>9} {found['currency']}  ({found['how']})")
                else:
                    misses.append({'title': item['title'], 'why': err})
                    print(f"{item['title'][:50]:50}  -- {err}")
            ctx.close()
    saved = None
    if results and not dry:
        saved = http(API, {'action': 'prices', 'prices': results}, {'X-Wishlist-Key': key()}).get('saved')
        print(f'saved {saved} of {len(results)}')
    with open(LOG, 'w') as f:
        json.dump({'at': time.strftime('%Y-%m-%d %H:%M'), 'checked': len(todo), 'found': len(results), 'saved': saved, 'misses': misses}, f, indent=2)


if __name__ == '__main__':
    main()
