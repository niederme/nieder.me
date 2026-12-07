#!/usr/bin/env python3
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse
import json
import os
import re
from urllib.parse import parse_qs, urlsplit


REDIRECTS = {
    "/about": "/",
    "/about/": "/",
    "/about/index.html": "/",
    "/colophon": "/design-system/",
    "/colophon/": "/design-system/",
    "/colophon-style-guide": "/design-system/",
    "/colophon-style-guide/": "/design-system/",
    "/styleguide": "/design-system/#principles",
    "/styleguide/": "/design-system/#principles",
}


def gallery_routes():
    """Gallery slugs and paths from share/routes.json (written by scripts/build-galleries.mjs)."""
    try:
        return json.loads((Path(os.getcwd()) / "share" / "routes.json").read_text())
    except (OSError, ValueError):
        return []


def gallery_target(raw_path):
    """Mirror the deploy .htaccess gallery rules (docs/gallery-urls.md).

    Returns ("redirect", location), ("serve", path) or None.
    """
    url = urlsplit(raw_path)
    query = f"?{url.query}" if url.query else ""
    routes = gallery_routes()
    by_slug = {route["slug"]: route["path"] for route in routes}
    paths = set(by_slug.values())

    legacy = parse_qs(url.query).get("gallery", [None])[0]
    if legacy in by_slug and url.path in ("/", "/index.html"):
        return "redirect", f"/{by_slug[legacy]}/{query}"

    share = re.fullmatch(r"/share/([a-z0-9-]+)\.html", url.path)
    if share and share.group(1) in paths:
        return "redirect", f"/{share.group(1)}/{query}"

    match = re.fullmatch(r"/([a-z0-9-]+)(?:/(\d+))?(/?)", url.path)
    if not match or match.group(1) not in paths:
        return None
    path, slide, slash = match.groups()
    if not slide and not slash:
        return "redirect", f"/{path}/{query}"
    if slide and slash:
        return "redirect", f"/{path}/{slide}{query}"
    return "serve", f"/share/{path}.html"


class SiteRequestHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        redirect_target = REDIRECTS.get(urlsplit(self.path).path)
        gallery = gallery_target(self.path)
        if gallery and gallery[0] == "redirect":
            redirect_target = gallery[1]
        elif gallery:
            self.path = gallery[1]
        if redirect_target:
            self.send_response(301)
            self.send_header("Location", redirect_target)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return None

        translated_path = Path(self.translate_path(self.path))
        if not translated_path.exists():
            return self.send_site_404()

        return super().send_head()

    def send_site_404(self):
        error_path = Path(os.getcwd()) / "404.html"
        if not error_path.is_file():
            self.send_error(404, "File not found")
            return None

        body = error_path.read_bytes()
        self.send_response(404)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()

        if self.command != "HEAD":
            self.wfile.write(body)

        return None


def main():
    parser = argparse.ArgumentParser(description="Serve the static site with project 404 fallback.")
    parser.add_argument("port", type=int)
    parser.add_argument("--bind", default="0.0.0.0")
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.bind, args.port), SiteRequestHandler)
    print(f"Serving HTTP on {args.bind} port {args.port} (http://{args.bind}:{args.port}/) ...", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
