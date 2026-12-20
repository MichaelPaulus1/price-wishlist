# Preis-Wishlist

Firefox-Addon: Artikel aus Online-Shops auf eine Wishlist setzen und sehen, ob sie seitdem günstiger geworden sind.

- **Merken**: Auf einer Produktseite aufs Icon klicken und dann „Diese Seite merken“ wählen. Titel, Bild und Preis werden automatisch erkannt
  (JSON-LD `schema.org/Product`, Meta-Tags, Microdata, eigene Regeln für Amazon).
- **Kein Preis erkannt oder falscher Preis?** Mit „Preis auf der Seite markieren“ klickst du den Preis selbst an. Das Addon merkt sich das Element für diesen Shop.
- **Preisprüfung** läuft im Hintergrund (Standard alle 6 h, einstellbar). Das Popup zeigt den aktuellen Preis, den Preis beim Merken, die Änderung in % und den Tiefstpreis
  sowie eine kleine Verlaufskurve.
- **Badge** am Icon zeigt die Anzahl reduzierter Artikel. Sinkt ein Preis, kommt eine Desktop-Benachrichtigung.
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

## Release (CI/CD)

Firefox (Release) installiert nur signierte Addons. Mozilla signiert es „unlisted“, also ohne öffentliche Listung.
Das erledigt GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)):

- **Jeder Push/PR:** Tests, `web-ext lint` (Warnungen = Fehler), unsigniertes ZIP als Build-Artefakt.
- **Tag `v*`:** zusätzlich `web-ext sign --channel=unlisted` und ein GitHub-Release mit der signierten `.xpi`.

Neue Version veröffentlichen:

```sh
node scripts/release.mjs 0.3.0   # setzt die Version, testet, committet, taggt v0.3.0, pusht
```

Danach die `.xpi` vom GitHub-Release herunterladen und in Firefox öffnen. Die Daten bleiben erhalten, weil die Addon-ID gleich bleibt.
AMO nimmt jede Version nur einmal an, deshalb besteht das Skript auf einer höheren Versionsnummer.

**Einmalig einrichten:** API-Schlüssel unter <https://addons.mozilla.org/developers/addon/api/key/> anlegen und als
Repository-Secrets `AMO_JWT_ISSUER` (JWT-Aussteller) und `AMO_JWT_SECRET` (JWT-Geheimnis) hinterlegen.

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
