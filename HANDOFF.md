# Handoff

## 2026-12-04 | Shorterline gallery palette

John likes the Midtown skyline idea and is reviewing the palette. In the [site Figma file](https://www.figma.com/design/KdeI4HyP59Cmr4YQjCQxQg/2026b-nieder.me-Site?node-id=200-4408), compare warm gray and red (200:4408) with the blue original (191:11165). Both are editable backgrounds only. Preview with both schedules at `/Users/niederme/.codex/visualizations/2026/12/03/01a23deb-4f64-7e73-b438-232bfc379adf/shorterline-warm-preview.png` using `assets/images/projects/shorterline/light-and-dark.png`. Await John's palette choice before integrating. No Shorterline site edits in this pass.

## 2026-12-03 | Parcel Scanner

The three-slide gallery is ready for John’s review on `codex/homepage-galleries` in `/Users/niederme/Repos/nieder.me/.worktrees/galleries-preview`. [Preview slide 02](http://niederstudio.tail670acd.ts.net:8001/#gallery/parcel-scanner/2) and [Figma](https://www.figma.com/design/KdeI4HyP59Cmr4YQjCQxQg/2026b-nieder.me-Site?node-id=157-13674). The illustration introduces automatic Gmail scanning, Parcel for Mac shows the result, and the closing caption explains Claude and Python. The gallery check passed and slide 02 was verified in a browser.

Edit `content/galleries/parcel-scanner.md` and use the JPEGs in `assets/images/projects/parcel-scanner/`. Keep the original private screenshots out of the site and Figma. Slide 02 uses fictional shipments and a masked sample number. The watcher generates `index.html`. Await feedback on the new slide. Changes are local, with unrelated edits in the worktree.

## 2026-12-03 | Resy gallery copy

Read this first for the homepage caption work. John is directing edits one slide at a time. Wait for his next direction.

- Use `/Users/niederme/Repos/nieder.me/.worktrees/galleries-preview` on `codex/homepage-galleries`. [Slide 01](http://niederstudio.local:8001/#gallery/resy-discovery) and [slide 02](http://niederstudio.local:8001/#gallery/resy-discovery/2) both showed the new headlines on port 8001. The gallery build check passed.
- Edit only `content/galleries/resy-discovery.md` for this gallery. Read the current file first, as John edits it too. The watcher generates the templates in `index.html`. Never edit those by hand. If updates stall, run `node scripts/build-galleries.mjs --watch`. Leave changes uncommitted. No push or merge without John’s go-ahead.
- Slide 01 is the setup. John approved “Expanding Resy beyond the reservation.” Keep the existing body about growth since 2014, editorial investment, and the biggest app update since launch.
- Slide 02 is a draft awaiting John’s review. He proposed “we asked ourselves” and three questions about becoming diners’ first stop, helping them choose, and giving them a reason to return. The current draft connects that hypothesis to booking Baroo from the Los Angeles Hit List. Keep the hypothesis distinct from measured outcomes.
- Slides 03–05 cover navigation, the monthly column, and a direct link to Resy. Leave them until John asks. [Full case study](https://nieder.me/work/resy-discovery/) for context.
- Use a short bold headline, blank lines between paragraphs, curly quotes and apostrophes, no mid-dots or em dashes. Ground each caption in the image. Keep closing links unbolded. AIQuota and Girolle are already edited.

## 2026B redesign

**2026** is the current live site. **2026B** is the redesign in local preview on `codex/homepage-galleries`. Use **2026B** when referring to its future design system.

The homepage, eight linkable galleries, and resume-only Work page are the references for the 2026B design system. Gallery URLs are clean paths, for example `/girolle/` and `/girolle/3` (see `docs/gallery-urls.md`). Old `/?gallery=girolle&slide=3` and `/#gallery/girolle/3` links still work. Each gallery gets a generated `share/<path>.html` homepage copy with its own preview image, served for its paths by the deploy .htaccess and the dev servers.

The public branch uses placeholders for the Daily Milly and NiederDaily screenshots. The local dev-live preview keeps the originals on `local/2026b-preview`. Keep that branch local.

Before launch, reconcile the downloadable resume with the Work page (the PDF omits Hearst and gives a different start month for independent work). Girolle shows the brand deck and credits Ben for the product. Its gallery has no external link.

## 2026 live site

Branch `main`.

## Current Focus
- **NiederBlog** (11ty + Sveltia static blog) shipped to staging via #137 and is live at `/2026/blog/`. Active design polish (image breakout, listing styles) ahead of the production cutover. The portfolio remains live across the homepage, work index, four case studies (Resy Discovery, Resy AI Search, AIQuota, SendMoi), and policy pages.

## Recent Shipped Work
- **Responsive article-grid rework** (#152): About page restructured so the intro (lede), portrait, and body are direct grid children — wide layout is meta (cols 1–3) · lede (cols 4–12) with the portrait (cols 10–12) beside the body content, stacking meta→intro→portrait→body on narrow. On case studies, the sidecar captions and the `aside-float` phone figure are now contained across every desktop band: the caption sidecar was decoupled from the 4-col `--case-study-support-width` track, the meta fills its own grid track, and the `image-medium` caption is a real grid column — eliminating the horizontal-scroll overflow and the phone overlapping adjacent sections. Includes a homepage bio-lede copy pass.
- **Lede type tokens** (`76d3470`): added a `--lede-*` scale (homepage, 24/22/20px · 1.25) in `styles.css` and a parallel `--case-study-lede-*` group (24px · 1.35 · -0.01em · 300) in `work-case-study.css`, referenced from the lead paragraphs (`.topper-lead-strong`, `.experience-item-current p`, `.about-home-lead`, `p.about-lede`, `.case-study-lede`, blog `p.lede`). Value-preserving; a few intentional per-breakpoint literals left in place.
- **NiederBlog**: static blog at `/blog/` built with Eleventy from Markdown in `content/articles/`, deployed as inert files like the rest of the site. Reuses the site shell (rail/mobile nav, footer, theme/grid toggles, GA4) and emits full canonical/OG/Twitter metadata plus JSON-LD (`Article` + `BreadcrumbList` for posts, `Blog`/`CollectionPage` for index/tags) with prod-literal `@id`s and environment-aware location URLs. Includes tag archives, an RSS feed at `/feed.xml`, a `Blog` nav item across every page, and Sveltia CMS at `/admin/` (GitHub backend via a Cloudflare Worker OAuth relay; local-repository mode for on-machine editing). Generated `blog/`, `admin/`, `feed.xml`, and `sitemap.xml` are gitignored build output; CI runs `npm ci && npm run build` (with the env-appropriate `SITE_URL`) before checks, minification, and deploy (#137).
- Per-page canonical and OG/Twitter metadata across every public page, validated by `scripts/check-social-metadata.py` in CI.
- JSON-LD Schema.org structured data: `Person` + `WebSite` graph on the homepage, plus `Article` + `BreadcrumbList` + `Person` on each case study (#129, #130).
- Custom `404.html` wired through Apache via `ErrorDocument`, with deploy-time path rewriting so staging serves `/2026/404.html` and production serves `/404.html`.
- Expanded `.htaccess` redirect set: canonical-host (`www.nieder.me` → `nieder.me`), legacy `/portfolio/*` → `/2016/portfolio/*`, `/work/somm-ai/` and `/resy-ai-demo.html` → `/work/resy-search-ai/`, `/sendmoi/*` and `/mailmoi/*` → `send.moi`, plus the original `/colophon` and `/styleguide` redirects.
- Sitemap submission verified in Google Search Console. Deploy now writes a fresh `sitemap.xml` directly into the staging tree instead of comparing against the working tree, so routine `lastmod` drift never blocks a deploy (#132).
- AIQuota hero logo recompressed (161 KB → 34 KB) and three orphaned side-nav PNGs removed.
- Case-study teaser cards now use `loading="lazy"`, halving mobile LCP on case study pages.
- `defer` added to every `<script src="main.js">`.
- CI bumped to `actions/checkout@v6`, `actions/setup-node@v6`, `actions/setup-python@v6` so workflows run on Node 24.
- Production deploys are gated on `scripts/check-social-metadata.py`.
- GA4 weekly analytics report filters to production hosts only, so staging traffic stops skewing the numbers (#133).

## Open Follow-ups
- **About / case-study layout polish** (optional, from #152): the case-study portrait sidecar renders at a modest 2-col width on desktop — could be widened if more prominence is wanted. A hero element (`.work-article-hero-content` / `.work-article-eyebrow`) clips past the viewport at ≥1500px; it's clipped (no scrollbar) so cosmetic, but worth a look.
- **Blog production cutover**: the blog is live on staging only. Run the manual "Deploy Production" workflow (or `make deploy-prod`) to publish it at the root domain.
- **Sample post cleanup**: `content/articles/hello-world.md` still contains placeholder/test content (a test image with `alt`/link of "test"); replace or remove before the production cutover.
- **Per-image media sizes**: optional `fullMedia` `layout` presets (text-column / wide / full-bleed) for per-image width control.
- **Sveltia editor component**: optional custom block so `fullMedia` is a fillable form in the web editor instead of pasted shortcode syntax.
- Hero asset optimization on case studies: in-article hero images and demo videos still total several MB and dominate mobile bandwidth even after the lazy-load fix. Worth a focused sprint to compress and re-export.
- Optional CSS split: `assets/css/work-case-study.css` is shared across case studies, the work index, the 404 page, policy pages, and now the blog. A per-route split or critical-CSS inline pass would help mobile first paint.

## Verification
- Run the full local check set before merging:
  - `npm ci && npm run build` (build the blog first so the checks below see generated `blog/` and `admin/`)
  - `git diff --check`
  - `bash scripts/check-launch-case-studies.sh`
  - `bash scripts/check-case-study-rail.sh`
  - `bash scripts/check-case-study-blocks.sh`
  - `bash scripts/check-policy-pages.sh`
  - `bash scripts/check-ga4-analytics.sh`
  - `bash scripts/check-image-organization.sh`
  - `python3 scripts/check-deploy-2026.py`
  - `python3 scripts/check-global-nav.py`
  - `python3 scripts/check-social-metadata.py`
  - `make check-sitemap` (generates + validates; `sitemap.xml` is gitignored build output now, not a committed byte-exact artifact)

## Notes
- `drafts/` should not be linked from public pages.
- When creating the next unpublished case study, start under `drafts/work/<slug>/` and promote it only when ready.
