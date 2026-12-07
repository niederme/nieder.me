#!/usr/bin/env node
// Renders the homepage project galleries from content/galleries/*.md into the
// <template id="gallery-<slug>"> blocks in index.html.
//
// index.html stays a committed static file (browser-sync and the deploy rsync
// serve it as is); this script only rewrites the gallery templates in place,
// so running it twice changes nothing.
//
//   node scripts/build-galleries.mjs          rebuild once
//   node scripts/build-galleries.mjs --watch  rebuild whenever a gallery .md
//                                             or a gallery image changes
//   node scripts/build-galleries.mjs --check  exit 1 if index.html is stale
//
// It also writes share/<path>.html: a copy of the homepage whose title,
// description and social image are the gallery's own. Galleries live at clean
// paths, /<path>/ for the first slide and /<path>/<n> for the others (see
// docs/gallery-urls.md). The deploy's .htaccess and the dev servers serve
// share/<path>.html for those paths, and the gallery script opens the right
// gallery and slide. <path> is the gallery's slug unless its front matter sets
// `path:` (Wishlist does, so the gift list itself keeps /wishlist/).
//
// share/routes.json lists every gallery's slug and path, for the deploy's
// .htaccess and the dev servers (scripts/dev-routes.cjs, scripts/serve-static.py).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, watch } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CONTENT = join(ROOT, "content/galleries");
const INDEX = join(ROOT, "index.html");
const SHARE = join(ROOT, "share");
const SITE = "https://nieder.me";

// ---------- Markdown file ----------

function parseValue(raw) {
  const v = raw.trim();
  if (v === "null" || v === "~" || v === "") return null;
  if (v.startsWith('"')) return JSON.parse(v);
  return v.replace(/\s+#.*$/, "");
}

// Front matter is a small, fixed YAML shape: scalar keys plus `links`, a list of
// { label, url } pairs. Values may be quoted ("…") or bare.
function parseFrontMatter(text, file) {
  const data = { links: [] };
  let inLinks = false;
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const item = line.match(/^\s*-\s+(\w+):\s*(.*)$/);
    const nested = line.match(/^\s+(\w+):\s*(.*)$/);
    const top = line.match(/^(\w+):\s*(.*)$/);
    if (inLinks && item) data.links.push({ [item[1]]: parseValue(item[2]) });
    else if (inLinks && nested) data.links[data.links.length - 1][nested[1]] = parseValue(nested[2]);
    else if (top) {
      inLinks = top[1] === "links";
      if (!inLinks) data[top[1]] = parseValue(top[2]);
      else if (top[2].trim() && top[2].trim() !== "[]") throw new Error(`${file}: links must be a list`);
    } else throw new Error(`${file}: can't read front matter line: ${line}`);
  }
  return data;
}

const paragraphs = (text) =>
  text.split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);

function parseGallery(file) {
  const src = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const fm = src.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!fm) throw new Error(`${file}: missing front matter`);
  const meta = parseFrontMatter(fm[1], file);
  const [introText, ...sections] = src.slice(fm[0].length).split(/^## .*$/m);
  const slides = sections.map((body, i) => {
    const image = body.match(/^-\s*Image:\s*`?([^`\n]+?)`?\s*$/m);
    const alt = body.match(/^-\s*Alt:\s*(.*)$/m);
    const caption = body.replace(/^-\s*(Image|Alt):.*$/gm, "");
    // A slide without an image (e.g. "Imagery to come") is just a caption.
    const path = image ? image[1].trim() : "";
    return { image: path && path !== "none" ? path : null, alt: alt ? alt[1].trim() : "", caption: paragraphs(caption) };
  });
  return { ...meta, intro: paragraphs(introText), slides };
}

// ---------- HTML ----------

const escText = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s) => escText(s).replace(/"/g, "&quot;");
const isExternal = (url) => /^https?:\/\//.test(url);
const linkAttrs = (url) =>
  `href="${escAttr(url)}"` + (isExternal(url) ? ' target="_blank" rel="noopener noreferrer"' : "");

// Inline Markdown only: **bold**, *italic*, [text](url).
function inline(md) {
  return escText(md)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, url) => `<a ${linkAttrs(url.replace(/&amp;/g, "&"))}>${text}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
}

// Cache-bust each image by its content, so a replaced file reloads everywhere.
const versions = new Map();
function versioned(path) {
  if (!versions.has(path)) {
    const hash = createHash("sha1").update(readFileSync(join(ROOT, path))).digest("hex").slice(0, 8);
    versions.set(path, `${path}?v=${hash}`);
  }
  return versions.get(path);
}

function renderGallery(g) {
  const out = [`    <template id="gallery-${g.slug}">`, `      <div class="gallery-info">`];
  if (g.subheading) out.push(`        <p class="gallery-subhead">${inline(g.subheading)}</p>`);
  for (const p of g.intro) out.push(`        <p>${inline(p)}</p>`);
  if (g.links.length) {
    out.push(`        <div class="gallery-links">`);
    for (const l of g.links) {
      out.push(
        `          <a ${linkAttrs(l.url)}><span class="link-label">${escText(l.label)}</span><span class="link-arrow" aria-hidden="true"></span></a>`
      );
    }
    out.push(`        </div>`);
  }
  out.push(`      </div>`, `      <div class="gallery-slides">`);
  for (const s of g.slides) {
    if (!s.image) {
      out.push(`        <figure><figcaption>${s.caption.map(inline).join(" ")}</figcaption></figure>`);
      continue;
    }
    out.push(`        <figure>`, `          <img src="${escAttr(versioned(s.image))}" alt="${escAttr(s.alt)}" />`);
    if (s.caption.length === 1) out.push(`          <figcaption>${inline(s.caption[0])}</figcaption>`);
    else if (s.caption.length > 1) {
      out.push(`          <figcaption>`);
      for (const p of s.caption) out.push(`            <p>${inline(p)}</p>`);
      out.push(`          </figcaption>`);
    }
    out.push(`        </figure>`);
  }
  out.push(`      </div>`, `    </template>`);
  return out.join("\n");
}

// ---------- Share pages ----------

// Width and height of a JPEG or PNG, for og:image:width and og:image:height.
function imageSize(path) {
  const d = readFileSync(join(ROOT, path));
  if (d.readUInt32BE(0) === 0x89504e47) return [d.readUInt32BE(16), d.readUInt32BE(20)];
  for (let i = 2; i < d.length; ) {
    if (d[i] !== 0xff) { i++; continue; }
    const marker = d[i + 1];
    if (marker === 0xd8 || marker === 0xd9) { i += 2; continue; }
    const length = d.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return [d.readUInt16BE(i + 7), d.readUInt16BE(i + 5)];
    }
    i += 2 + length;
  }
  throw new Error(`${path}: can't read the image size`);
}

// The homepage card's one-line description, used as the share description.
function cardDescription(html, slug) {
  const card = html.match(new RegExp(`<a class="project"[^>]*data-project="${slug}"[\\s\\S]*?</a>`));
  const line = card && card[0].match(/<\/strong>\s*<span>([\s\S]*?)<\/span>/);
  if (!line) throw new Error(`index.html has no project card for "${slug}"`);
  return line[1].replace(/\s+/g, " ").trim();
}

function setMeta(html, attr, key, value) {
  // Long tags are written across lines: <meta\n  name="description"\n  content="…" />
  const re = new RegExp(`(<meta\\s+${attr}="${key}"\\s+content=")[^"]*(")`);
  if (!re.test(html)) throw new Error(`index.html has no <meta ${attr}="${key}">`);
  return html.replace(re, (m, a, b) => `${a}${value}${b}`);
}

function renderShare(html, g) {
  const slide = g.slides.find((s) => s.image);
  if (!slide) return null;
  const [width, height] = imageSize(slide.image);
  const title = `${escAttr(g.title)} | John Niedermeyer`;
  const description = cardDescription(html, g.slug);
  const url = `${SITE}/${g.path}/`;
  const image = `${SITE}/${versioned(slide.image)}`;
  const type = /\.png$/i.test(slide.image) ? "image/png" : "image/jpeg";
  const alt = escAttr(slide.alt);
  // Served at /<path>/ and /<path>/<n>, one level below the homepage, so relative
  // URLs resolve against the homepage's folder (here, under /2026b/ or locally).
  if (!/<base href="\.\/" \/>/.test(html)) throw new Error('index.html has no <base href="./" />');
  let out = html.replace(/<base href="\.\/" \/>/, '<base href="../" />');
  out = out.replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`);
  out = out.replace(
    /(<meta name="viewport"[^>]*>\n)/,
    `$1    <meta name="robots" content="noindex" />\n`
  );
  const set = [
    ["name", "description", description],
    ["property", "og:title", title],
    ["property", "og:description", description],
    ["property", "og:url", url],
    ["property", "og:image", image],
    ["property", "og:image:secure_url", image],
    ["property", "og:image:type", type],
    ["property", "og:image:width", width],
    ["property", "og:image:height", height],
    ["property", "og:image:alt", alt],
    ["name", "twitter:title", title],
    ["name", "twitter:description", description],
    ["name", "twitter:url", url],
    ["name", "twitter:image", image],
    ["name", "twitter:image:alt", alt],
  ];
  for (const [attr, key, value] of set) out = setMeta(out, attr, key, value);
  const banner = `<!-- Generated by scripts/build-galleries.mjs from index.html and content/galleries/${g.slug}.md. Don't edit. -->\n`;
  return out.replace(/^<!doctype html>\n/i, (m) => m + banner);
}

// ---------- Build ----------

function build() {
  versions.clear();
  let html = readFileSync(INDEX, "utf8");
  const before = html;
  const files = readdirSync(CONTENT).filter((f) => f.endsWith(".md") && f !== "README.md").sort();
  const galleries = [];
  for (const f of files) {
    const g = parseGallery(join(CONTENT, f));
    if (g.slug !== f.replace(/\.md$/, "")) throw new Error(`${f}: slug "${g.slug}" doesn't match the file name`);
    g.path = g.path || g.slug;
    if (!/^[a-z0-9-]+$/.test(g.path)) throw new Error(`${f}: path "${g.path}" must be lowercase letters, digits and hyphens`);
    const card = html.match(new RegExp(`<a class="project" href="([^"]*)"[^>]*data-project="${g.slug}"`));
    if (!card || card[1] !== `${g.path}/`) throw new Error(`${f}: index.html's project card for "${g.slug}" must link to "${g.path}/"`);
    const re = new RegExp(`^ *<template id="gallery-${g.slug}">[\\s\\S]*?</template>`, "m");
    if (!re.test(html)) throw new Error(`${f}: index.html has no <template id="gallery-${g.slug}">`);
    html = html.replace(re, () => renderGallery(g));
    galleries.push(g);
  }
  const shares = [];
  const routes = [];
  const keep = new Set(["routes.json"]);
  for (const g of galleries) {
    const page = renderShare(html, g);
    if (!page) continue;
    routes.push({ slug: g.slug, path: g.path });
    keep.add(`${g.path}.html`);
    const file = join(SHARE, `${g.path}.html`);
    const current = existsSync(file) ? readFileSync(file, "utf8") : null;
    if (current !== page) shares.push({ file, page });
  }
  const routesFile = join(SHARE, "routes.json");
  const routesJson = JSON.stringify(routes, null, 2) + "\n";
  if ((existsSync(routesFile) ? readFileSync(routesFile, "utf8") : null) !== routesJson) {
    shares.push({ file: routesFile, page: routesJson });
  }
  // Share pages for galleries that were removed or moved to another path.
  const stale = existsSync(SHARE) ? readdirSync(SHARE).filter((f) => !keep.has(f)).map((f) => join(SHARE, f)) : [];
  const changed = html !== before || shares.length > 0 || stale.length > 0;
  return { html, changed, indexChanged: html !== before, shares, stale, count: files.length };
}

const args = new Set(process.argv.slice(2));

function run() {
  const { html, changed, indexChanged, shares, stale, count } = build();
  if (args.has("--check")) {
    if (changed) {
      console.error("index.html galleries or share pages are out of date: run node scripts/build-galleries.mjs");
      process.exit(1);
    }
    console.log(`Galleries up to date (${count}).`);
    return;
  }
  if (indexChanged) writeFileSync(INDEX, html);
  if (shares.length) mkdirSync(SHARE, { recursive: true });
  for (const s of shares) writeFileSync(s.file, s.page);
  for (const file of stale) rmSync(file);
  console.log(changed ? `Rebuilt ${count} galleries into index.html and share/.` : `Galleries unchanged (${count}).`);
}

run();

if (args.has("--watch")) {
  let timer;
  const rebuild = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        run();
      } catch (err) {
        console.error(err.message);
      }
    }, 100);
  };
  watch(CONTENT, rebuild);
  watch(join(ROOT, "assets/images/projects"), { recursive: true }, rebuild);
  console.log("Watching content/galleries and assets/images/projects…");
}
