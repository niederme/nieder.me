#!/usr/bin/env python3
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
DEPLOY_SCRIPT = ROOT / "scripts" / "deploy-2026.sh"

contents = DEPLOY_SCRIPT.read_text()
public_dirs = sorted(
    path.parent.name for path in ROOT.glob("*/index.html") if not path.parent.name.startswith(".")
)

required_tokens = [
    'cp index.html "$STAGING_DIR/"',
    'stage_public_dir assets',
    "rsync -a --include '.htaccess' --exclude '.*' \"$1\" \"$STAGING_DIR/\"",
    "--exclude '.*/'",
    "Refusing to deploy hidden files or directories from staging",
    'PUBLIC_DIRS=(',
    'ROOT_PUBLIC_FILES=(',
    'RSYNC_DELETE_ARGS=(',
    'RSYNC_UPDATE_ARGS=(',
    'RewriteEngine On',
    'RewriteCond %{HTTP_HOST} ^www\\.nieder\\.me$ [NC]',
    'RewriteRule ^ https://nieder.me%{REQUEST_URI} [R=301,L,NE]',
    r'RewriteRule ^about(/index\.html|/)?$ ${site_path}/ [R=301,L]',
    'RewriteRule ^portfolio/?$ /2016/portfolio/ [R=301,L]',
    'RewriteRule ^portfolio/nyt-invisible-child/?$ /2016/portfolio/nyt-invisible-child/ [R=301,L]',
    'RewriteRule ^portfolio/buzzfeed-social-mission-control/?$ /2016/portfolio/buzzfeed-social-mission-control/ [R=301,L]',
    'RewriteRule ^work/somm-ai/?$ ${site_path}/work/resy-search-ai/ [R=301,L]',
    'RewriteRule ^resy-ai-demo\\.html$ ${site_path}/work/resy-search-ai/ [R=301,L]',
    # /sendmoi/ is the SendMoi gallery now (docs/gallery-urls.md); its policy pages still go to send.moi.
    'RewriteRule ^(${gallery_paths:-none})/([0-9]+)?$ ${site_path}/share/\\$1.html [L]',
    'RewriteRule ^share/(${gallery_paths:-none})\\.html$ ${site_path}/\\$1/ [R=301,L]',
    'stage_public_dir share',
    'RewriteRule ^sendmoi/(accessibility|privacy|terms)/?$ https://send.moi/\\$1/ [R=301,L,NE]',
    'RewriteRule ^mailmoi/?$ https://send.moi/ [R=301,L,NE]',
    'RewriteRule ^mailmoi/(accessibility|privacy|terms)/?$ https://send.moi/\\$1/ [R=301,L,NE]',
    'design_system_redirect_path="${site_path}/design-system/"',
    'styleguide_redirect_path="${site_path}/design-system/#principles"',
    'RewriteRule ^colophon/?$ ${design_system_redirect_path} [R=301,L]',
    'RewriteRule ^colophon-style-guide/?$ ${design_system_redirect_path} [R=301,L]',
    'RewriteRule ^styleguide/?$ ${styleguide_redirect_path} [R=301,L,NE]',
    'ErrorDocument 404 ${error_document_path}',
    'site_path="$(python3 - "$SITE_URL"',
    'SYNC_PATHS=("$STAGING_DIR/.htaccess"',
    'prefix_root_url',
    'href="{prefix}/"',
    'ControlMaster=auto',
    'nieder-deploy-${ssh_control_id}.sock',
    '404.html',
    'favicon.ico',
    'robots.txt',
    'sitemap.xml',
    'for file in "${ROOT_PUBLIC_FILES[@]}"; do',
    'cp "$file" "$STAGING_DIR/"',
    'SYNC_PATHS+=("$STAGING_DIR/$file")',
    'for dir in "${PUBLIC_DIRS[@]}"; do',
    'if [[ -d "$dir" ]]; then',
    'stage_public_dir "$dir"',
    'if [[ -d "$STAGING_DIR/$dir" ]]; then',
    'SYNC_PATHS+=("$STAGING_DIR/$dir")',
    'if [[ "$dir" == "work" ]]; then',
    'rsync "${RSYNC_DELETE_ARGS[@]}"',
    'rsync "${RSYNC_UPDATE_ARGS[@]}"',
    'Sync work/ without --delete',
    'resume_pdf_cache_bust=',
    'assets/files/John-Niedermeyer-Resume.pdf',
    './scripts/update-sitemap.py --site-url "$SITE_URL" --site-root "$STAGING_DIR" --source-root . --output "$STAGING_DIR/sitemap.xml"',
]

for token in required_tokens:
    if token not in contents:
        print(f"missing expected deploy token: {token}")
        sys.exit(1)

match = re.search(r"PUBLIC_DIRS=\(\n(?P<body>.*?)\n\)", contents, re.DOTALL)
if not match:
    print("missing PUBLIC_DIRS block in deploy script")
    sys.exit(1)

listed_dirs = []
for line in match.group("body").splitlines():
    stripped = line.strip()
    if not stripped or stripped.startswith("#"):
        continue
    listed_dirs.append(stripped)

# The sitemap must be generated from the staged site, after every public
# directory is copied in, not from a scan of the checkout.
sitemap_at = contents.find("./scripts/update-sitemap.py")
dirs_copied_at = contents.find('stage_public_dir "$dir"')
if sitemap_at < dirs_copied_at:
    print("sitemap must be generated after public directories are staged")
    sys.exit(1)

listed_set = set(listed_dirs)
public_set = set(public_dirs)

missing_dirs = sorted(public_set - listed_set)
extra_dirs = sorted(listed_set - public_set)

if missing_dirs:
    print("deploy allowlist is missing top-level public directories:")
    for directory in missing_dirs:
        print(f"- {directory}")
    sys.exit(1)

if extra_dirs:
    print("deploy allowlist includes directories that are not top-level public pages:")
    for directory in extra_dirs:
        print(f"- {directory}")
    sys.exit(1)

print("deploy-2026 verifier passed")
