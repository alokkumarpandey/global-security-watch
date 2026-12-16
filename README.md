# Global Security Watch

A free, non-commercial index of cybersecurity incidents, advisories and outages. It collects
headlines from approved official sources, shows a short factual description, and links every
story to the original publisher. It runs entirely on free GitHub services: no server, no
database, no paid APIs, no accounts.

- **Site:** static [Astro](https://astro.build) 7 pages on GitHub Pages.
- **Collection:** a scheduled GitHub Actions job (once a day at 00:17 UTC, best effort).
- **State:** the published site itself. Each run reads the previous `/data/*.json` back from
  the live site, merges new stories, prunes old ones and redeploys. Nothing is committed to
  the repository, so it never grows (see [How state works](#how-state-works)).

Requirements and design decisions: [PROJECT_REQUIREMENTS.md](PROJECT_REQUIREMENTS.md), with
the changes listed under [Differences from the requirements](#differences-from-the-requirements).

## Run it locally

Needs Node.js 26 LTS (or 22.23.4+). No secrets, no paid services, no live network for demo data.

```bash
npm ci
npm run collect -- --fixture   # made-up demo stories into ./data (never contacts a feed)
npm run dev                    # http://localhost:4321
```

| Command | What it does |
|---|---|
| `npm run dev` / `npm run preview` | Dev server / serve the built `dist/` |
| `npm run build` | Build the site from `./data` into `dist/` |
| `npm run collect -- --fixture` | Demo data from `tests/fixtures/sources` |
| `npm run collect -- --live [--init] [--state-url URL]` | Real collection from approved sources |
| `npm run validate [-- --production]` | Check `./data`; `--production` also refuses demo data |
| `npm run prune [-- --max-records N]` | Re-apply corrections and retention to `./data` |
| `npm run check:size` | Measure `dist/`; fail over the hard cap |
| `npm run lint` / `npm run typecheck` | ESLint / `tsc` + `astro check` |
| `npm test` | Unit and integration tests (mocked network) |
| `npm run test:e2e` | Playwright: desktop + mobile, non-root base path, no-JS, axe WCAG scan |

Demo data shows a yellow **Demo data** banner, and `validate --production` rejects it, so
mock news can never be published.

## Launch checklist (owner)

1. **Create a public GitHub repository** (for example `global-security-watch`) and push this
   folder to `main`. Public repositories get free standard Actions runners and free Pages.
2. **`config/site.json`** already points at `alokkumarpandey/global-security-watch`; change
   `correctionsUrl`, `repositoryUrl` and `userAgent` if the repository moves.
3. **Approve sources.** In `config/sources.json`, read each enabled source's `termsUrl` and
   `approval.notes`. For each one you approve, set `approval.approvedBy` (your name) and
   `approval.approvedAt` (date). The collector ignores any source without `approvedBy`.
   Leave a source unapproved, or set `"enabled": false`, if reuse is unclear.
4. **Repository settings:**
   - *Settings → Pages → Build and deployment → Source:* **GitHub Actions**.
   - *Settings → Actions → General:* allow actions; workflow permissions **Read repository
     contents** (the workflows ask for exactly what they need).
   - *Settings → Branches:* protect `main` (require pull requests and the CI check, block
     force pushes).
   - *Settings → Billing:* keep the Actions/Packages spending limit at **$0**.
   - *Settings → Code security:* turn on **Private vulnerability reporting** (used by
     SECURITY.md).
5. **First run:** *Actions → Publish → Run workflow*, tick **initialize**. This is the only
   time the collector may start from empty state.
6. **Check the run log:** each source prints `status=ok` or `status=error code=…`, then one
   summary line with counts and bytes.
7. **Open the site** at the URL shown on the deploy job (normally
   `https://alokkumarpandey.github.io/global-security-watch/`). Check the home page on a phone, try the filters,
   open a few "Read original article" links and compare them with the originals.
8. **Watch the schedule.** The run starts at 00:17 UTC (06:02 in Nepal); change the `cron` line in
   `.github/workflows/publish.yml` to move it. GitHub may delay or skip
   them, and **disables scheduled workflows in a public repository after 60 days with no
   repository activity**. Re-enable from the Actions tab when that happens; the red
   "News may be out of date" banner appears on the site after 30 hours without a refresh.

## Operations runbook

**Routine.** GitHub emails the repository owner when a workflow fails; that is the
monitoring. Weekly: skim failed runs and spot-check a few stories against the originals.
Monthly: re-read source terms, check repository and Pages size, merge Dependabot updates,
confirm the schedule is still enabled.

**A source is failing.** See `/sources/` on the site or the run log for the error code
(`http-404`, `timeout`, `too-large`, `parse-error`, …). Other sources keep working and the
failing source's existing stories stay up. To stop it, set `"enabled": false` and push.

**Correct or remove a story.** Find its `id` in `/data/news.json` on the live site, then in
`config/editorial-rules.json` either add it to `denyIds` (removal) or add an `overrides`
entry such as `{"<id>": {"title": "…", "summary": null}}`. Push to `main`; the publish
workflow runs and the change applies on every later run, so the story cannot come back.
Copies already taken by search engines, feed readers or forks are outside our control.

**Emergency stop.** *Actions → Publish → ⋯ → Disable workflow*. The last deployed site stays
up. To take a story down immediately, add it to `denyIds` and run *Publish* manually once.

**Everything failed / state lost.** If every source fails, the run stops before deploying and
the current site stays as it is. If the site's `/data/` files are missing or corrupt, the run
also stops ("fails closed"). Only if you deliberately want to start again from nothing, run
*Publish* with **initialize** ticked. Do not restore removed stories from old copies.

**Rollback code.** Revert the commit on `main` through a pull request. Never rewrite `main`'s
history.

## How state works

```
approved feeds ─┐
status APIs ────┼─► collect ─► validate ─► build ─► deploy to Pages
CISA catalogue ─┘      ▲                                │
                       └──── previous /data/*.json ◄────┘
```

- `news.json`: the stories (also what the search box loads), `seen.json`: ids already
  imported (so pruned stories are not re-imported), `source-health.json`: latest result per
  source, `manifest.json`: schema version, mode, counts and the last successful refresh.
- Fetched with a cache-busting query so the Pages CDN cannot serve an old copy.
- If a deploy fails, the next run starts from what is actually live, so nothing is lost.
- Limits (in `config/site.json`): 90-day retention, 10,000 stories, 25 MiB state, seen ids
  120 days / 25,000, site warning at 50 MiB and hard cap at 100 MiB.

## Security

- The collector only contacts `https` hosts listed in `config/sources.json`; redirects are
  re-checked, IP-literal hosts are refused, responses are capped (bytes counted after
  decompression), retries are bounded and `Retry-After` is honoured.
- XML with a DTD or entity declaration is refused. Feed HTML is reduced to plain text and
  rendered only through Astro escaping or `textContent` (`innerHTML` is blocked by lint).
- Each page carries a Content-Security-Policy `<meta>` with hashes for Astro's scripts.
  GitHub Pages cannot send custom response headers, so `frame-ancestors` and similar
  header-only protections are not available.
- CI runs with a read-only token, no secrets and demo data only. The publish workflow has no
  write access to the repository at all; only its deploy job can write to Pages. Third-party
  actions are pinned to full commit SHAs.
- See [SECURITY.md](SECURITY.md) for reporting and known advisories.

## Cost guardrails

Public repository + standard runners + GitHub Pages + default `github.io` URL = no charge
under GitHub's current terms. The workflows use no larger runners, no Packages, no LFS and
keep artifacts for one day. Free terms can change: if a provider changes its limits, switch
the affected source off rather than pay. One short publish run a day (plus CI on each push)
is far inside free public-repository usage. A private repository would need a paid plan
for Pages.

## Differences from the requirements

Agreed with the owner on 16 December 2026:

1. **No `news-state` data branch.** The previous state is read back from the deployed site
   instead. Same guarantees (bounded, fails closed, survives a failed deploy) with no
   force-pushes, no write token and no repository growth.
2. **Launch sources are official only:** CISA advisories and its Known Exploited
   Vulnerabilities catalogue, UK NCSC, and the GitHub, Cloudflare, OpenAI, Google Cloud, AWS
   and Azure status pages. News publishers stay off until their terms are reviewed.
3. **NIST NVD is left off:** over 100 new CVEs a day would swamp the page. The CISA catalogue
   covers the actively exploited subset.
4. **Simplified:** no incident grouping across sources (only identical links are merged and
   credited), plain CSS instead of Tailwind, simple word search instead of a search library,
   no DNS-rebinding guard (hosts come only from our own config).
5. **Malformed XML is parsed leniently:** broken items have no valid link and are rejected;
   a truncated feed still yields its complete items.

## Limitations

- Not real time; scheduled runs can be late or skipped.
- Category labels come from keyword rules and can be wrong.
- Status-page volume is high (many minor incidents). Raise `minFetchIntervalMinutes`, or
  disable a status source, if it crowds out other stories.
- The search box downloads `news.json` (about 0.25 MB at today's live volume, gzip-compressed by
  Pages) on first use.
