# Preis-Wishlist

Firefox-Addon: Artikel aus Online-Shops auf eine Wishlist setzen und sehen, ob sie seitdem günstiger geworden sind.

- **Merken**: Auf einer Produktseite aufs Icon klicken und dann „Diese Seite merken“ wählen. Titel, Bild und Preis werden automatisch erkannt
  (JSON-LD `schema.org/Product`, Meta-Tags, Microdata, eigene Regeln für Amazon).
- **Kein Preis erkannt oder falscher Preis?** Mit „Preis auf der Seite markieren“ klickst du den Preis selbst an. Das Addon merkt sich das Element
  für diesen Artikel (und als Vorschlag für den Shop), verankert an einem festen Bereich der Seite.
- **Schutz vor Fehlgriffen:** Liest die Hintergrundprüfung plötzlich weniger als 40 % oder mehr als 250 % des letzten Preises, wird der Wert
  nicht übernommen, sondern im Popup zur Bestätigung angezeigt. Ein Klick auf die Verlaufskurve zeigt alle Preisstände; falsche lassen sich löschen.
- **Preisprüfung** läuft im Hintergrund (Standard alle 6 h, einstellbar). Das Popup zeigt den aktuellen Preis, den Preis beim Merken, die Änderung in % und den Tiefstpreis
  sowie eine kleine Verlaufskurve.
- **Alarm** per Desktop-Benachrichtigung ab einem einstellbaren Preisnachlass (Standard 10 %). Verglichen wird mit dem Preis beim Merken,
  nach einem Alarm mit dem zuletzt gemeldeten Preis. Das **Badge** am Icon zählt die Artikel, die mindestens so stark reduziert sind.
- **Wunschpreis** pro Artikel (optional, im Popup unter dem Artikel): meldet sich, sobald der Preis ihn erreicht, unabhängig von der Prozent-Schwelle.
- **Ordner** (z. B. „Kameras“) in der Leiste oben im Popup. Neue Artikel landen im gewählten Ordner, verschieben geht pro Artikel.
- Alles bleibt lokal (`storage.local`). Export und Import als JSON gibt es in den Einstellungen.

## Entwicklung

Reines JavaScript, kein Build-Schritt.

```sh
# Tests (Preis-Parser, JSON-LD, URL-Normalisierung)
node --test tests/

# Addon temporär laden: about:debugging → „Dieser Firefox“ → „Temporäres Add-on laden“ → manifest.json
# oder mit web-ext (npm nötig, dann einmal: npm ci):
npx web-ext run          # startet ein frisches Firefox-Profil mit dem Addon
npx web-ext lint
```

## CI/CD

GitHub Actions ([`.github/workflows/`](.github/workflows/)):

- **Jeder Push/PR:** Tests, `web-ext lint` (Mozillas Addon-Prüfung inkl. unsicherer DOM-/`eval`-Muster, Warnungen = Fehler),
  `npm audit` (ab „high“, befristete Ausnahmen in [`scripts/audit-gate.mjs`](scripts/audit-gate.mjs)), **zizmor** (Sicherheits-Lint der Workflows), **CodeQL** (statische Analyse, auch wöchentlich),
  unsigniertes ZIP als Build-Artefakt.
- **Tag `v*`:** zusätzlich `web-ext sign --channel=unlisted` (Mozilla signiert, nicht öffentlich gelistet), Build-Provenance-Attestierung
  und ein GitHub-Release mit `price-wishlist-<version>.xpi` und `updates.json`.

Neue Version veröffentlichen:

```sh
node scripts/release.mjs 0.4.0   # setzt die Version, testet, committet, taggt v0.4.0, pusht
```

### Automatische Updates

`manifest.json` → `update_url` zeigt auf `releases/latest/download/updates.json`. Firefox fragt das etwa einmal am Tag ab
(sofort: about:addons → Zahnrad → „Nach Updates suchen“) und installiert neue Versionen selbst. Die Daten bleiben erhalten.
Nur die erste Version mit `update_url` (0.3.0) muss einmal von Hand aus dem Release installiert werden.

Herkunft einer `.xpi` prüfen: `gh attestation verify price-wishlist-0.3.0.xpi -R MichaelPaulus1/price-wishlist`

### Abhängigkeiten

Das Addon selbst hat keine Abhängigkeiten. Renovate ([`renovate.json`](renovate.json)) hält das Build-Werkzeug aktuell
(web-ext, GitHub Actions per Commit-Hash gepinnt, zizmor). Minor/Patch werden nach grüner CI automatisch gemergt, weil ein Merge
nichts veröffentlicht. Majors sind aus, Sicherheitsfixes kommen sofort mit Label `security`.

**Einmalig eingerichtet:** Repository-Secrets `AMO_JWT_ISSUER` / `AMO_JWT_SECRET`
(API-Schlüssel von <https://addons.mozilla.org/developers/addon/api/key/>).

## Grenzen

- Shops, die den Preis erst per JavaScript nachladen, stehen nicht im abgerufenen HTML. Dafür gibt es die Option „Hintergrund-Tab“:
  Die Seite wird kurz in einem inaktiven Tab geladen.
- Bot-Schutz (Captcha, Cloudflare) kann die Hintergrundprüfung blockieren. Der Artikel zeigt dann „⚠ Prüfung fehlgeschlagen“.
- Varianten (Größe/Farbe) werden über die URL unterschieden. Merke den Artikel mit der gewünschten Variante ausgewählt.

## Aufbau

| Datei | Zweck |
|---|---|
| `src/extract.js` | Preis-/Produkterkennung auf einem `Document` (im Tab und im Hintergrund via `DOMParser`) |
| `src/background.js` | Event-Page: einziger Schreiber der Wishlist, Alarm-Prüfung, Badge, Benachrichtigungen |
| `src/picker.js` | Element-Auswahl, wenn kein Preis erkannt wurde |
| `src/shared.js` | URL-Normalisierung, Formatierung (auch in Popup und Optionen) |
| `popup/` | Wishlist-Ansicht |
| `options/` | Einstellungen, markierte Selektoren, Export/Import |
