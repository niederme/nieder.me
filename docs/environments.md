# Environments

nieder.me is served from one cPanel/Apache host (behind Cloudflare) at
`/home2/suckahs/public_html/nieder`. Three copies of the site live there:

| URL | Server folder | What it is | How it gets there |
| --- | --- | --- | --- |
| `https://nieder.me/` | `nieder/` | Production | Manual: the **Deploy Production** workflow (`deploy-production.yml`) or `make deploy-prod` |
| `https://nieder.me/2026b/` | `nieder/2026b/` | **Staging** for the 2026B redesign and everything after it | Automatic: every push to `main` runs **Deploy Staging** (`deploy.yml`); or `make deploy-stage` |
| `https://nieder.me/2026/` | `nieder/2026/` | **Archive** of the earlier 2026 site, frozen | Manual only: the **Deploy 2026 Archive** workflow (`deploy-archive-2026.yml`) |

## Staging moved from /2026 to /2026b (December 7, 2026)

Until December 7, 2026, staging deployed to `/2026`, so merging the 2026B
redesign into `main` (PR 237, December 5) overwrote the earlier 2026 site there.
John wanted that earlier site kept, so:

- Staging now deploys to `/2026b`. `scripts/deploy-2026.sh` defaults to
  `DEPLOY_PATH=.../nieder/2026b` and `SITE_URL=https://nieder.me/2026b`, and the
  Makefile, `.eleventy.cjs` and `scripts/release.sh` use the same base.
- `/2026` was restored from the tag `archive-2026` (commit `fb9532a`, "Hide
  NiederBlog from the 2026 homepage and site navigation", November 29, 2026), the
  last `main` commit before PR 237. It's deployed with that commit's own build and
  deploy script, so it looks exactly as it did.
- Nothing deploys to `/2026` automatically any more. To re-publish the archive,
  run **Deploy 2026 Archive** from the Actions tab. Don't move the
  `archive-2026` tag.

The production deploy only syncs the site's own paths, so it never touches the
`2026/`, `2026b/` or `2016/` folders.
