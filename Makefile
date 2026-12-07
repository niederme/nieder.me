.PHONY: dev dev-lan dev-local dev-live dev-thread dev-live-thread dev-blog build build-prod site-url site-url-stage site-url-prod sitemap check-sitemap check-social design-tokens check-design-tokens deploy-stage deploy-prod archive-root-2016 release-stage release-prod issue-create

PORT ?= 8000
THREAD_BASE_PORT ?= 8001
BIND ?= 0.0.0.0
LOCAL_HOST ?= localhost
PORT_AUTO ?= 1
PORT_SCAN_LIMIT ?= 25
LIVE ?= 0
LIVE_FILES ?= **/*.html,assets/css/**/*.css,assets/js/**/*.js
BLOG_PORT ?= 8080
PREVIEW_ENV ?= $(HOME)/.codex/bin/codex-preview-env
SITE_URL ?= https://nieder.me/2026b
ISSUE_TITLE ?=
ISSUE_BODY_FILE ?=
RELEASE_VERSION ?=
RELEASE_TITLE ?=
RELEASE_NOTES_FILE ?=

.DEFAULT_GOAL := dev

site-url:
	@./scripts/set-site-url.sh "$(SITE_URL)"

site-url-stage: SITE_URL := https://nieder.me/2026b
site-url-stage: site-url

site-url-prod: SITE_URL := https://nieder.me
site-url-prod: site-url

# Build the blog (blog/, feed.xml, admin/) into the repo root. SITE_URL controls
# the environment-aware URL base used in generated pages.
build:
	@SITE_URL="$(SITE_URL)" npm run build

build-prod: SITE_URL := https://nieder.me
build-prod: build

# Live-rebuild authoring loop for posts/templates/CMS config (includes drafts).
dev-blog:
	@if [ ! -x "$(PREVIEW_ENV)" ]; then \
		echo "Missing preview helper: $(PREVIEW_ENV)"; \
		echo "See /Users/niederme/.codex/docs/web-preview-convention.md"; \
		exit 1; \
	fi; \
	set -- --port "$(BLOG_PORT)" --scan-limit "$(PORT_SCAN_LIMIT)" --local-host localhost; \
	if [ "$(PORT_AUTO)" != "1" ]; then set -- "$$@" --no-port-auto; fi; \
	if ! PREVIEW_ENV_OUTPUT="$$("$(PREVIEW_ENV)" "$$@")"; then \
		if [ "$(PORT_AUTO)" = "1" ]; then \
			echo "Set BLOG_PORT manually, for example: make dev-blog BLOG_PORT=8081"; \
		else \
			echo "Use a different port, for example: make dev-blog BLOG_PORT=8081"; \
			echo "Or enable auto port selection: make dev-blog PORT_AUTO=1"; \
		fi; \
		exit 1; \
	fi; \
	eval "$$PREVIEW_ENV_OUTPUT"; \
	if [ "$$PORT_WAS_BUSY" = "1" ]; then echo "Port $(BLOG_PORT) is already in use. Using $$PORT_TO_USE instead."; fi; \
	echo "Opening blog preview after Eleventy starts…"; \
	OPENED_BLOG_PREVIEW=0; \
	SITE_URL="$(SITE_URL)" npm run dev -- --port=$$PORT_TO_USE 2>&1 | while IFS= read -r line; do \
		echo "$$line"; \
		case "$$line" in \
			*"[11ty] Server at "*) \
				if [ "$$OPENED_BLOG_PREVIEW" != "1" ]; then \
					BLOG_PREVIEW_URL="$$(printf '%s\n' "$$line" | sed -n 's|.*Server at \(http://[^ ]*\).*|\1|p')"; \
					if [ -n "$$BLOG_PREVIEW_URL" ]; then \
						BLOG_PREVIEW_URL="$${BLOG_PREVIEW_URL%/}/blog/"; \
						echo "Opening blog preview: $$BLOG_PREVIEW_URL"; \
						open "$$BLOG_PREVIEW_URL" >/dev/null 2>&1; \
						OPENED_BLOG_PREVIEW=1; \
					fi; \
				fi; \
				;; \
		esac; \
	done

# Generated sitemap (gitignored output, like feed.xml). Built fresh; not committed.
sitemap: build
	@./scripts/update-sitemap.py --site-url https://nieder.me

# Validates the generated sitemap (XML well-formedness + blog/admin scoping)
# after a build, rather than diffing a committed byte-exact copy.
check-sitemap: build
	@./scripts/update-sitemap.py --site-url https://nieder.me

check-social: build
	@./scripts/check-social-metadata.py

design-tokens:
	@./scripts/extract-design-tokens.py

check-design-tokens:
	@./scripts/extract-design-tokens.py --check

deploy-stage: build
	@./scripts/deploy-2026.sh

deploy-prod: build-prod
	@./scripts/deploy-prod.sh

archive-root-2016:
	@./scripts/archive-root-2016.sh

release-stage:
	@if [ -z "$(RELEASE_VERSION)" ]; then \
		echo "RELEASE_VERSION is required. Example: make release-stage RELEASE_VERSION=2026.04.22"; \
		exit 1; \
	fi
	@set -- "$(RELEASE_VERSION)" --staging; \
	if [ -n "$(RELEASE_TITLE)" ]; then set -- "$$@" --title "$(RELEASE_TITLE)"; fi; \
	if [ -n "$(RELEASE_NOTES_FILE)" ]; then set -- "$$@" --notes-file "$(RELEASE_NOTES_FILE)"; fi; \
	./scripts/release.sh "$$@"

release-prod:
	@if [ -z "$(RELEASE_VERSION)" ]; then \
		echo "RELEASE_VERSION is required. Example: make release-prod RELEASE_VERSION=2026.04.22 RELEASE_TITLE='2026 Portfolio Launch'"; \
		exit 1; \
	fi
	@set -- "$(RELEASE_VERSION)" --prod; \
	if [ -n "$(RELEASE_TITLE)" ]; then set -- "$$@" --title "$(RELEASE_TITLE)"; fi; \
	if [ -n "$(RELEASE_NOTES_FILE)" ]; then set -- "$$@" --notes-file "$(RELEASE_NOTES_FILE)"; fi; \
	./scripts/release.sh "$$@"

dev:
	@LIVE_MODE="$(LIVE)"; \
	if [ "$$LIVE_MODE" = "1" ]; then \
		if ! command -v npx >/dev/null 2>&1; then \
			echo "npx is required for live reload. Install Node.js first: https://nodejs.org/"; \
			exit 1; \
		fi; \
		if ! node -e "require('node:path')" >/dev/null 2>&1; then \
			echo "Your current Node runtime does not support 'node:path'."; \
			echo "Current version: $$(node -v 2>/dev/null || echo 'unknown')"; \
			echo "Use a newer Node (recommended: nvm use 20), then rerun with LIVE=1."; \
			exit 1; \
		fi; \
		if ! npx --version >/dev/null 2>&1; then \
			echo "npx is unavailable with the current Node/NPM setup."; \
			echo "Current Node version: $$(node -v 2>/dev/null || echo 'unknown')"; \
			echo "Use a newer Node (recommended: nvm use 20), then rerun with LIVE=1."; \
			exit 1; \
		fi; \
	fi; \
	if [ ! -x "$(PREVIEW_ENV)" ]; then \
		echo "Missing preview helper: $(PREVIEW_ENV)"; \
		echo "See /Users/niederme/.codex/docs/web-preview-convention.md"; \
		exit 1; \
	fi; \
	set -- --port "$(PORT)" --scan-limit "$(PORT_SCAN_LIMIT)" --local-host "$(LOCAL_HOST)"; \
	if [ "$(PORT_AUTO)" != "1" ]; then set -- "$$@" --no-port-auto; fi; \
	if ! PREVIEW_ENV_OUTPUT="$$("$(PREVIEW_ENV)" "$$@")"; then \
		if [ "$(PORT_AUTO)" = "1" ]; then \
			echo "Set PORT manually, for example: make dev PORT=8080"; \
		else \
			echo "Use a different port, for example: make dev PORT=8080"; \
			echo "Or enable auto port selection: make dev PORT_AUTO=1"; \
		fi; \
		exit 1; \
	fi; \
	eval "$$PREVIEW_ENV_OUTPUT"; \
	if [ "$$PORT_WAS_BUSY" = "1" ]; then echo "Port $(PORT) is already in use. Using $$PORT_TO_USE instead."; fi; \
	if [ "$$LIVE_MODE" = "1" ]; then \
		echo "Live reload on this Mac: $$LOCAL_URL"; \
		echo "Live reload on your network: $$LAN_URL"; \
		echo "(Ctrl+C to stop)"; \
		(sleep 0.8; open "$$LOCAL_URL/") >/dev/null 2>&1 & \
		node scripts/build-galleries.mjs --watch & GALLERIES_PID=$$!; \
		trap 'kill $$GALLERIES_PID 2>/dev/null' EXIT INT TERM; \
		npx browser-sync start --config scripts/browser-sync.config.cjs --server . --files '$(LIVE_FILES)' --host $(BIND) --port $$PORT_TO_USE --no-open; \
	else \
		echo "Serving on this Mac: $$LOCAL_URL"; \
		echo "Serving on your network: $$LAN_URL"; \
		echo "(Ctrl+C to stop)"; \
		(sleep 0.8; open "$$LOCAL_URL/") >/dev/null 2>&1 & \
		if command -v node >/dev/null 2>&1; then node scripts/build-galleries.mjs; fi; \
		python3 scripts/serve-static.py $$PORT_TO_USE --bind $(BIND); \
	fi

dev-lan: dev

dev-thread: PORT := $(THREAD_BASE_PORT)
dev-thread: dev

dev-local:
	@LIVE_MODE="$(LIVE)"; \
	if [ "$$LIVE_MODE" = "1" ]; then \
		if ! command -v npx >/dev/null 2>&1; then \
			echo "npx is required for live reload. Install Node.js first: https://nodejs.org/"; \
			exit 1; \
		fi; \
		if ! node -e "require('node:path')" >/dev/null 2>&1; then \
			echo "Your current Node runtime does not support 'node:path'."; \
			echo "Current version: $$(node -v 2>/dev/null || echo 'unknown')"; \
			echo "Use a newer Node (recommended: nvm use 20), then rerun with LIVE=1."; \
			exit 1; \
		fi; \
		if ! npx --version >/dev/null 2>&1; then \
			echo "npx is unavailable with the current Node/NPM setup."; \
			echo "Current Node version: $$(node -v 2>/dev/null || echo 'unknown')"; \
			echo "Use a newer Node (recommended: nvm use 20), then rerun with LIVE=1."; \
			exit 1; \
		fi; \
	fi; \
	if [ ! -x "$(PREVIEW_ENV)" ]; then \
		echo "Missing preview helper: $(PREVIEW_ENV)"; \
		echo "See /Users/niederme/.codex/docs/web-preview-convention.md"; \
		exit 1; \
	fi; \
	set -- --port "$(PORT)" --scan-limit "$(PORT_SCAN_LIMIT)" --local-host "$(LOCAL_HOST)" --local-only; \
	if [ "$(PORT_AUTO)" != "1" ]; then set -- "$$@" --no-port-auto; fi; \
	if ! PREVIEW_ENV_OUTPUT="$$("$(PREVIEW_ENV)" "$$@")"; then \
		if [ "$(PORT_AUTO)" = "1" ]; then \
			echo "Set PORT manually, for example: make dev-local PORT=8080"; \
		else \
			echo "Use a different port, for example: make dev-local PORT=8080"; \
			echo "Or enable auto port selection: make dev-local PORT_AUTO=1"; \
		fi; \
		exit 1; \
	fi; \
	eval "$$PREVIEW_ENV_OUTPUT"; \
	if [ "$$PORT_WAS_BUSY" = "1" ]; then echo "Port $(PORT) is already in use. Using $$PORT_TO_USE instead."; fi; \
	if [ "$$LIVE_MODE" = "1" ]; then \
		echo "Live reload local-only: $$LOCAL_URL (Ctrl+C to stop)"; \
		(sleep 0.8; open "$$LOCAL_URL/") >/dev/null 2>&1 & \
		node scripts/build-galleries.mjs --watch & GALLERIES_PID=$$!; \
		trap 'kill $$GALLERIES_PID 2>/dev/null' EXIT INT TERM; \
		npx browser-sync start --config scripts/browser-sync.config.cjs --server . --files '$(LIVE_FILES)' --host localhost --port $$PORT_TO_USE --no-open; \
	else \
		echo "Serving local-only: $$LOCAL_URL (Ctrl+C to stop)"; \
		(sleep 0.8; open "$$LOCAL_URL/") >/dev/null 2>&1 & \
		if command -v node >/dev/null 2>&1; then node scripts/build-galleries.mjs; fi; \
		python3 scripts/serve-static.py $$PORT_TO_USE --bind localhost; \
	fi

dev-live: LIVE := 1
dev-live: dev

dev-live-thread: PORT := $(THREAD_BASE_PORT)
dev-live-thread: LIVE := 1
dev-live-thread: dev

issue-create:
	@if [ -z "$(ISSUE_TITLE)" ]; then \
		echo "ISSUE_TITLE is required."; \
		echo "Example: make issue-create ISSUE_TITLE='Fix login bug' ISSUE_BODY_FILE=/tmp/issue.md"; \
		exit 1; \
	fi
	@if [ -n "$(ISSUE_BODY_FILE)" ]; then \
		./scripts/create-gh-issue.sh --title "$(ISSUE_TITLE)" --body-file "$(ISSUE_BODY_FILE)"; \
	else \
		./scripts/create-gh-issue.sh --title "$(ISSUE_TITLE)"; \
	fi
