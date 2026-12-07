// Gallery clean paths for the browser-sync preview (make dev-live, dev-live-thread).
// The deploy's .htaccess does the same on the server, and scripts/serve-static.py
// does it for the plain preview. See docs/gallery-urls.md.
//
//   /<path>/  and  /<path>/<n>     serve share/<path>.html
//   /<path>   and  /<path>/<n>/    redirect to the canonical form
//   /share/<path>.html             redirects to /<path>/
//   /?gallery=<slug>&…             redirects to /<path>/?gallery=<slug>&…, where
//                                  the gallery script picks the slide and tidies the address
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const ROUTES = join(__dirname, "..", "share", "routes.json");

function routes() {
  try {
    return JSON.parse(readFileSync(ROUTES, "utf8"));
  } catch {
    return [];
  }
}

function redirect(res, location) {
  res.writeHead(301, { Location: location, "Content-Length": "0" });
  res.end();
}

module.exports = function galleryRoutes(req, res, next) {
  const url = new URL(req.url, "http://localhost");
  const all = routes();
  const byPath = new Map(all.map((r) => [r.path, r]));
  const bySlug = new Map(all.map((r) => [r.slug, r]));

  const legacy = url.searchParams.get("gallery");
  if (legacy && (url.pathname === "/" || url.pathname === "/index.html") && bySlug.has(legacy)) {
    return redirect(res, `/${bySlug.get(legacy).path}/${url.search}`);
  }

  const share = url.pathname.match(/^\/share\/([a-z0-9-]+)\.html$/);
  if (share && byPath.has(share[1])) return redirect(res, `/${share[1]}/${url.search}`);

  const match = url.pathname.match(/^\/([a-z0-9-]+)(?:\/(\d+))?(\/?)$/);
  if (!match || !byPath.has(match[1])) return next();
  const [, path, slide, slash] = match;
  if (!slide && !slash) return redirect(res, `/${path}/${url.search}`);
  if (slide && slash) return redirect(res, `/${path}/${slide}${url.search}`);
  req.url = `/share/${path}.html${url.search}`;
  return next();
};
