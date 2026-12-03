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

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync, watch } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CONTENT = join(ROOT, "content/galleries");
const INDEX = join(ROOT, "index.html");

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

// ---------- Build ----------

function build() {
  versions.clear();
  let html = readFileSync(INDEX, "utf8");
  const before = html;
  const files = readdirSync(CONTENT).filter((f) => f.endsWith(".md") && f !== "README.md").sort();
  for (const f of files) {
    const g = parseGallery(join(CONTENT, f));
    if (g.slug !== f.replace(/\.md$/, "")) throw new Error(`${f}: slug "${g.slug}" doesn't match the file name`);
    const re = new RegExp(`^ *<template id="gallery-${g.slug}">[\\s\\S]*?</template>`, "m");
    if (!re.test(html)) throw new Error(`${f}: index.html has no <template id="gallery-${g.slug}">`);
    html = html.replace(re, () => renderGallery(g));
  }
  return { html, changed: html !== before, count: files.length };
}

const args = new Set(process.argv.slice(2));

function run() {
  const { html, changed, count } = build();
  if (args.has("--check")) {
    if (changed) {
      console.error("index.html galleries are out of date: run node scripts/build-galleries.mjs");
      process.exit(1);
    }
    console.log(`Galleries up to date (${count}).`);
    return;
  }
  if (changed) writeFileSync(INDEX, html);
  console.log(changed ? `Rebuilt ${count} galleries into index.html.` : `Galleries unchanged (${count}).`);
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
