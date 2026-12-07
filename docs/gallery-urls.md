# Gallery URLs

Each homepage gallery has its own clean path. The first slide uses the gallery's path, and every other slide adds its number.

| Address | Shows |
| --- | --- |
| `/girolle/` | Girolle, slide 1 |
| `/girolle/3` | Girolle, slide 3 |
| `/resy-discovery/2` | Resy Discovery, slide 2 |

The same paths work under any folder that serves the homepage: `/2026b/girolle/3` on staging, `/girolle/3` in production, and `http://niederstudio.tail670acd.ts.net:8001/girolle/3` in the preview.

## Paths

A gallery's path is its slug (the file name in `content/galleries/`) unless its front matter sets `path:`.

| Gallery | Path | Note |
| --- | --- | --- |
| AIQuota | `/aiquota/` | Nothing used this path before. The case study stays at `/work/ai-quota/`. |
| Daily Milly | `/daily-milly/` | |
| Girolle | `/girolle/` | |
| NiederDaily | `/niederdaily/` | |
| Note Ferry | `/note-ferry/` | |
| Parcel Scanner | `/parcel-scanner/` | |
| Resy Discovery | `/resy-discovery/` | |
| SendMoi | `/sendmoi/` | This path used to redirect to send.moi. `/sendmoi/privacy`, `/sendmoi/terms` and `/sendmoi/accessibility` still redirect to send.moi, and so does `/mailmoi/`. |
| Shorterline | `/shorterline/` | |
| Wishlist | `/raindrop-wishlist/` | `/wishlist/` is the gift list itself, so the gallery has a path of its own. |

Each project card in `index.html` links to its gallery's path (`href="girolle/"`). `scripts/build-galleries.mjs` checks that every card matches its gallery's path.

## How it works

- `index.html` has `<base href="./" />`, so relative URLs keep pointing at the homepage's folder while the gallery script changes the address.
- `scripts/build-galleries.mjs` writes `share/<path>.html` for each gallery: the homepage with the gallery's own title, description, social image and `og:url`, and `<base href="../" />`. It also writes `share/routes.json`, which lists each gallery's slug and path.
- The deploy `.htaccess` (`scripts/deploy-2026.sh`) serves `share/<path>.html` for `/<path>/` and `/<path>/<n>`. Link previews get the gallery's own card, and the gallery script opens the right slide.
- `make dev`, `make dev-live` and the thread previews do the same through `scripts/serve-static.py` and `scripts/dev-routes.cjs`.

## Navigation

- Opening a gallery from the homepage adds one history entry. Moving between slides replaces it, so Back closes the gallery and returns to the homepage at the same scroll position, with focus on the card. Forward reopens it.
- Closing a gallery that was opened directly goes to the homepage folder (`/`, or `/2026b/` on staging).
- The arrow keys, the arrow buttons, the thumbnails and swiping all update the address.

## Redirects and odd addresses

| Request | Result |
| --- | --- |
| `/girolle` | 301 to `/girolle/` |
| `/girolle/3/` | 301 to `/girolle/3` |
| `/girolle/1` | Slide 1; the address becomes `/girolle/` |
| `/girolle/0`, `/girolle/99` | The nearest slide (first or last); the address follows |
| `/girolle/abc` | The site 404 page |
| `/?gallery=girolle&slide=3` (old) | 301 to `/girolle/?gallery=girolle&slide=3`, then the address becomes `/girolle/3` |
| `/#gallery/girolle/3` (older) | The address becomes `/girolle/3` in the browser |
| `/share/girolle.html` | 301 to `/girolle/` |

Gallery pages are `noindex` and stay out of `sitemap.xml` and `llms.txt`, as the `?gallery=` pages were.

## Adding or renaming a gallery

1. Add `content/galleries/<slug>.md` and its `<template id="gallery-<slug>">` and project card in `index.html`. Point the card at `<path>/`.
2. Before choosing a path, check that nothing else on nieder.me uses it: a folder in this repo, a redirect in `scripts/deploy-2026.sh` and `scripts/serve-static.py`, or a folder that only exists on the server (`curl -sI https://nieder.me/<path>/`).
3. Run `node scripts/build-galleries.mjs`. It rewrites the share pages and `share/routes.json`, and deletes share pages for paths that are gone.
4. If a gallery moves to a new path, its old address stops working. Add a redirect for it in `scripts/deploy-2026.sh`.
