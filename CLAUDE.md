# Preis-Wishlist — Claude Context

Firefox WebExtension (Manifest V3, Firefox ≥ 140), plain JS, no build step, no backend. The user writes German; UI text is German, code and comments English.

- `src/extract.js` is shared by the tab (injected via `scripting.executeScript`) and the background page (on `DOMParser` output), so it must stay DOM-only. No `browser.*` and no globals besides `PW_extract`/`PW_parsePrice`. It also exports via `module.exports` for the node tests.
- `src/background.js` is the **only writer** of `items` (via `mutateItems`, serialized). Popup and options page send messages; options writes only `settings`/`selectors`.
- Storage: `storage.local` → `items`, `folders`, `settings`, `selectors` (host → CSS selector), `ui`, `thumb:<itemId>` (local thumbnail, kept out of `items` so check writes stay small); `storage.session` → `check` (progress).
- Price source order in `extract()`: item selector (`item.selector`, set by the picker) → built-in shop rules (`SITE_SELECTORS`, always anchored at the buy box) → shop-wide picked selector (`selectors[host]`) → JSON-LD → meta → microdata. Amazon splits prices into `.a-price-whole`/`.a-price-fraction` with an empty `.a-offscreen`; `textOf()` handles that. The picker builds selectors that match *only* the clicked element, anchored at the nearest stable id.
- Background checks hold back readings outside 40–250 % of the last price as `item.suspect` (popup: accept/dismiss); history points can be deleted (`delete-price-point`).
- Tests: `node --test tests/` (`extract-dom.test.js` uses linkedom fixtures — add one for every shop layout that broke). Add a test case for every new price format or JSON-LD shape.
- CI: `.github/workflows/ci.yml` (tests, `web-ext lint --self-hosted --warnings-as-errors`, `npm audit --audit-level=high`, zizmor) + `codeql.yml`. Actions are pinned to commit SHAs with a version comment (Renovate `helpers:pinGitHubActionDigests`); keep `zizmor` clean, no `package-manager-cache` (release workflow), `npm ci --ignore-scripts`.
- Releases only via `node scripts/release.mjs <version>` — tag `v*` signs unlisted on AMO (secrets `AMO_JWT_ISSUER`/`AMO_JWT_SECRET`), attests provenance and publishes `price-wishlist-<v>.xpi` + `updates.json` (from `scripts/updates-json.mjs`) as the latest GitHub release. Installed copies self-update through `update_url` → `releases/latest/download/updates.json`, so the repo must stay public and release asset names must not change. AMO never accepts a version twice.
- Commits use the GitHub noreply address (repo-local git config); the repo is public.
