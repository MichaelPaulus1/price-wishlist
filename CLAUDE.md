# Preis-Wishlist — Claude Context

Firefox WebExtension (Manifest V3, Firefox ≥ 140), plain JS, no build step, no backend. The user writes German; UI text is German, code and comments English.

- `src/extract.js` is shared by the tab (injected via `scripting.executeScript`) and the background page (on `DOMParser` output), so it must stay DOM-only. No `browser.*` and no globals besides `PW_extract`/`PW_parsePrice`. It also exports via `module.exports` for the node tests.
- `src/background.js` is the **only writer** of `items` (via `mutateItems`, serialized). Popup and options page send messages; options writes only `settings`/`selectors`.
- Storage: `storage.local` → `items`, `folders`, `settings`, `selectors` (host → CSS selector), `ui`, `thumb:<itemId>` (local thumbnail, kept out of `items` so check writes stay small); `storage.session` → `check` (progress).
- Tests: `node --test tests/`. Add a test case for every new price format or JSON-LD shape.
- CI: `.github/workflows/ci.yml` (lint with `--warnings-as-errors`); releases only via `node scripts/release.mjs <version>` — tag `v*` signs unlisted on AMO (secrets `AMO_JWT_ISSUER`/`AMO_JWT_SECRET`) and attaches the `.xpi` to a GitHub release. Actions and `web-ext` are pinned to exact versions.
