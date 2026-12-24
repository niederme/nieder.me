#!/usr/bin/env python3
from __future__ import annotations

import argparse
import html
import os
import subprocess
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SITE_URL = "https://nieder.me"
# Paths are relative to the site root being scanned. In deploys that root is the
# staged public site, so most of these only matter for local runs over the repo.
EXCLUDED_PREFIXES = ("drafts/", "node_modules/", "_site/", "admin/", "wishlist/", "work/resy-web-booking/prototype/")
EXCLUDED_FILES = {"resy-ai-demo.html"}
# Directories that never hold public pages, at any depth. Every directory whose
# name starts with "." (.git, .claude/worktrees, .eleventy-dev, .worktrees,
# .tmp, .playwright-mcp, ...) is skipped as well.
EXCLUDED_DIR_NAMES = {"node_modules", "_site", "__pycache__"}


def is_hidden_or_tooling(relative: Path) -> bool:
  return any(part.startswith(".") or part in EXCLUDED_DIR_NAMES for part in relative.parts[:-1])


def is_excluded(relative: Path) -> bool:
  posix = relative.as_posix()
  return is_hidden_or_tooling(relative) or posix in EXCLUDED_FILES or posix.startswith(EXCLUDED_PREFIXES)


def is_redirect(path: Path) -> bool:
  contents = path.read_text(encoding="utf-8")
  return 'http-equiv="refresh"' in contents.lower()


def is_noindex(path: Path) -> bool:
  contents = path.read_text(encoding="utf-8").lower()
  return re.search(r'<meta\s+name="robots"\s+content="[^"]*noindex', contents) is not None


def page_url(relative: Path, site_url: str) -> str:
  if relative.name != "index.html":
    raise ValueError(f"expected index.html page, got {relative}")

  parent = relative.parent.as_posix()
  base = site_url.rstrip("/")
  if parent == ".":
    return f"{base}/"
  return f"{base}/{parent}/"


def lastmod(relative: Path, site_root: Path, source_root: Path) -> str:
  """Last commit date of the page's source file, else its file date.

  Staged copies share the repository's relative paths, so dates come from the
  source checkout even when the page being scanned is a staged copy.
  """
  result = subprocess.run(
    ["git", "-C", str(source_root), "log", "-1", "--format=%cs", "--", relative.as_posix()],
    check=False,
    capture_output=True,
    text=True,
  )
  if result.returncode == 0:
    committed_date = result.stdout.strip()
    if committed_date:
      return committed_date

  source_path = source_root / relative
  path = source_path if source_path.is_file() else site_root / relative
  timestamp = path.stat().st_mtime
  return datetime.fromtimestamp(timestamp, timezone.utc).date().isoformat()


def iter_index_pages(site_root: Path):
  """Yield index.html paths relative to site_root, never entering hidden or tooling dirs."""
  for current, dirnames, filenames in os.walk(site_root):
    dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and d not in EXCLUDED_DIR_NAMES)
    if "index.html" in filenames:
      yield (Path(current) / "index.html").relative_to(site_root)


def discover_pages(site_url: str, site_root: Path = ROOT, source_root: Path = ROOT) -> list[tuple[str, str]]:
  pages: list[tuple[str, str]] = []
  for relative in sorted(iter_index_pages(site_root)):
    path = site_root / relative
    if is_excluded(relative) or is_redirect(path) or is_noindex(path):
      continue
    pages.append((page_url(relative, site_url), lastmod(relative, site_root, source_root)))
  return pages


def render_sitemap(pages: list[tuple[str, str]]) -> str:
  lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ]
  for loc, modified in pages:
    lines.extend(
      [
        "  <url>",
        f"    <loc>{html.escape(loc, quote=True)}</loc>",
        f"    <lastmod>{modified}</lastmod>",
        "  </url>",
      ]
    )
  lines.append("</urlset>")
  return "\n".join(lines) + "\n"


def validate_xml(contents: str) -> None:
  ET.fromstring(contents)


def main() -> int:
  parser = argparse.ArgumentParser(description="Generate sitemap.xml from public index.html pages.")
  parser.add_argument("--site-url", default=DEFAULT_SITE_URL)
  parser.add_argument(
    "--output",
    type=Path,
    default=ROOT / "sitemap.xml",
    help="Output path for the generated sitemap (default: repository sitemap.xml).",
  )
  parser.add_argument(
    "--site-root",
    type=Path,
    default=ROOT,
    help="Directory holding the public site to scan. Deploys pass the staged site; "
    "the default (the repository) is for local previews only.",
  )
  parser.add_argument(
    "--source-root",
    type=Path,
    default=ROOT,
    help="Git checkout used for lastmod dates (default: this repository).",
  )
  parser.add_argument("--check", action="store_true", help="Fail if sitemap.xml is not up to date.")
  args = parser.parse_args()

  sitemap_path = args.output.expanduser()
  if not sitemap_path.is_absolute():
    sitemap_path = Path.cwd() / sitemap_path

  rendered = render_sitemap(discover_pages(args.site_url, args.site_root.resolve(), args.source_root.resolve()))
  validate_xml(rendered)

  if args.check:
    current = sitemap_path.read_text(encoding="utf-8") if sitemap_path.exists() else ""
    if current != rendered:
      print("sitemap.xml is out of date. Run scripts/update-sitemap.py.", file=sys.stderr)
      return 1
    print("sitemap.xml is up to date.")
    return 0

  sitemap_path.parent.mkdir(parents=True, exist_ok=True)
  sitemap_path.write_text(rendered, encoding="utf-8")
  try:
    display_path = sitemap_path.relative_to(ROOT)
  except ValueError:
    display_path = sitemap_path
  print(f"Wrote {display_path}")
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
