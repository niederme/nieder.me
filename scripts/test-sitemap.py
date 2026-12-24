#!/usr/bin/env python3
"""Regression tests for sitemap generation and deploy staging.

Guards against the bug where the sitemap was built by scanning the whole
checkout, so local tooling directories (.claude/worktrees, .eleventy-dev, ...)
leaked into the deployed sitemap as URLs that 404.

Run: python3 scripts/test-sitemap.py
"""
from __future__ import annotations

import importlib.util
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITEMAP_NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"

spec = importlib.util.spec_from_file_location("update_sitemap", ROOT / "scripts" / "update-sitemap.py")
update_sitemap = importlib.util.module_from_spec(spec)
spec.loader.exec_module(update_sitemap)

PAGE = "<!doctype html><title>page</title>"
REDIRECT = '<!doctype html><meta http-equiv="refresh" content="0; url=/">'
NOINDEX = '<!doctype html><meta name="robots" content="noindex, follow">'

# Development and tooling output that must never become a URL.
LEAKY_PAGES = [
  ".claude/worktrees/feature-a/index.html",
  ".claude/worktrees/feature-a/work/index.html",
  ".claude/worktrees/feature-a/blog/some-post/index.html",
  ".eleventy-dev/index.html",
  ".eleventy-dev/blog/index.html",
  ".eleventy-dev/blog/draft-post/index.html",
  ".worktrees/old/index.html",
  ".tmp/preview/index.html",
  ".playwright-mcp/index.html",
  ".cache/build/index.html",
  "work/.claude/worktrees/x/index.html",
  "blog/.eleventy-dev/index.html",
  "node_modules/some-pkg/index.html",
  "_site/blog/index.html",
  "work/__pycache__/index.html",
]


def write(root: Path, relative: str, contents: str = PAGE) -> None:
  path = root / relative
  path.parent.mkdir(parents=True, exist_ok=True)
  path.write_text(contents, encoding="utf-8")


def locs(sitemap: str) -> list[str]:
  return [el.text for el in ET.fromstring(sitemap).iter(f"{SITEMAP_NS}loc")]


class DiscoverPagesTest(unittest.TestCase):
  def setUp(self) -> None:
    self.tmp = Path(tempfile.mkdtemp(prefix="sitemap-test-"))
    self.site = self.tmp / "site"
    write(self.site, "index.html")
    write(self.site, "accessibility/index.html")
    write(self.site, "work/index.html")
    write(self.site, "blog/index.html")
    write(self.site, "blog/tags/ai/index.html")  # nested legitimate page
    write(self.site, "design-system/deep/nested/page/index.html")
    write(self.site, "about/index.html", REDIRECT)  # redirect stays out
    write(self.site, "work/private-case-study/index.html", NOINDEX)  # noindex stays out
    write(self.site, "wishlist/index.html")  # intentionally excluded
    write(self.site, "admin/index.html")
    write(self.site, "drafts/work/index.html")
    write(self.site, "work/resy-web-booking/prototype/index.html")
    write(self.site, "share/girolle.html")  # gallery share pages are not index pages
    for relative in LEAKY_PAGES:
      write(self.site, relative)

  def tearDown(self) -> None:
    shutil.rmtree(self.tmp)

  def discover(self, site_url: str) -> list[str]:
    return [loc for loc, _ in update_sitemap.discover_pages(site_url, self.site, self.site)]

  def test_production_urls(self) -> None:
    self.assertEqual(
      self.discover("https://nieder.me"),
      [
        "https://nieder.me/accessibility/",
        "https://nieder.me/blog/",
        "https://nieder.me/blog/tags/ai/",
        "https://nieder.me/design-system/deep/nested/page/",
        "https://nieder.me/",
        "https://nieder.me/work/",
      ],
    )

  def test_staging_urls_carry_the_2026b_prefix(self) -> None:
    urls = self.discover("https://nieder.me/2026b")
    self.assertIn("https://nieder.me/2026b/", urls)
    self.assertIn("https://nieder.me/2026b/blog/tags/ai/", urls)
    self.assertTrue(all(url.startswith("https://nieder.me/2026b/") for url in urls), urls)

  def test_archive_urls_carry_the_2026_prefix(self) -> None:
    urls = self.discover("https://nieder.me/2026/")
    self.assertIn("https://nieder.me/2026/work/", urls)
    self.assertTrue(all(url.startswith("https://nieder.me/2026/") for url in urls), urls)

  def test_no_hidden_or_tooling_urls(self) -> None:
    for url in self.discover("https://nieder.me"):
      for marker in ("/.", "node_modules", "_site", "__pycache__"):
        self.assertNotIn(marker, url)

  def test_lastmod_comes_from_source_git_history(self) -> None:
    source = self.tmp / "source"
    write(source, "work/index.html")
    env = {
      **os.environ,
      "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.com",
      "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.com",
      "GIT_AUTHOR_DATE": "2024-03-05T12:00:00Z", "GIT_COMMITTER_DATE": "2024-03-05T12:00:00Z",
    }
    for args in (["init", "-q"], ["add", "."], ["commit", "-q", "-m", "fixture"]):
      subprocess.run(["git", "-C", str(source), *args], check=True, env=env, capture_output=True)
    pages = dict(update_sitemap.discover_pages("https://nieder.me", self.site, source))
    self.assertEqual(pages["https://nieder.me/work/"], "2024-03-05")

  def test_rendered_sitemap_is_valid_xml(self) -> None:
    rendered = update_sitemap.render_sitemap(update_sitemap.discover_pages("https://nieder.me", self.site, self.site))
    update_sitemap.validate_xml(rendered)
    self.assertEqual(len(locs(rendered)), 6)


class DeployStagingTest(unittest.TestCase):
  """Runs the real deploy script in stage-only mode on a copy of the repo with
  tooling directories planted in it, as on a local machine with worktrees."""

  @classmethod
  def setUpClass(cls) -> None:
    if shutil.which("rsync") is None:
      raise unittest.SkipTest("rsync is required to stage the site")
    cls.tmp = Path(tempfile.mkdtemp(prefix="deploy-stage-test-"))
    cls.repo = cls.tmp / "repo"
    subprocess.run(
      ["rsync", "-a", "--exclude", ".git/", "--exclude", "node_modules/", "--exclude", ".claude/",
       "--exclude", ".eleventy-dev/", "--exclude", ".worktrees/", f"{ROOT}/", f"{cls.repo}/"],
      check=True,
    )
    for relative in LEAKY_PAGES:
      write(cls.repo, relative)
    write(cls.repo, "work/.claude/settings.local.json", "{}")
    write(cls.repo, "assets/.eleventy-dev/index.html")
    write(cls.repo, "work/.DS_Store", "")
    cls.staged = {}
    for name, site_url in (("prod", "https://nieder.me"), ("stage", "https://nieder.me/2026b")):
      out = cls.tmp / f"staged-{name}"
      subprocess.run(
        ["./scripts/deploy-2026.sh"],
        cwd=cls.repo,
        check=True,
        capture_output=True,
        env={**os.environ, "SITE_URL": site_url, "STAGE_OUTPUT_DIR": str(out)},
      )
      cls.staged[name] = (site_url, out)

  @classmethod
  def tearDownClass(cls) -> None:
    shutil.rmtree(cls.tmp, ignore_errors=True)

  def test_no_hidden_entries_staged_except_htaccess(self) -> None:
    for _, out in self.staged.values():
      hidden = [p.relative_to(out).as_posix() for p in out.rglob(".*") if p.name != ".htaccess"]
      self.assertEqual(hidden, [])
      self.assertTrue((out / ".htaccess").is_file())
      if (self.repo / "wishlist/.htaccess").exists():
        self.assertTrue((out / "wishlist/.htaccess").is_file())

  def test_sitemap_lists_only_staged_pages(self) -> None:
    for site_url, out in self.staged.values():
      urls = locs((out / "sitemap.xml").read_text(encoding="utf-8"))
      self.assertIn(f"{site_url}/", urls)
      self.assertIn(f"{site_url}/work/", urls)
      for url in urls:
        self.assertTrue(url.startswith(f"{site_url}/"), url)
        self.assertNotIn("/.", url)
        relative = url[len(site_url) + 1:]
        self.assertTrue((out / relative / "index.html").is_file(), f"{url} is not in the staged site")

  def test_redirect_and_excluded_pages_stay_out(self) -> None:
    for site_url, out in self.staged.values():
      urls = locs((out / "sitemap.xml").read_text(encoding="utf-8"))
      self.assertNotIn(f"{site_url}/wishlist/", urls)
      self.assertNotIn(f"{site_url}/admin/", urls)
      self.assertFalse(any("/drafts/" in url for url in urls))


if __name__ == "__main__":
  unittest.main(verbosity=2)
