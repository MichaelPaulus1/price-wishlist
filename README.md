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
# oder mit web-ext (npm nötig: pacman -S npm):
npx web-ext run          # startet ein frisches Firefox-Profil mit dem Addon
npx web-ext lint
```

## Dauerhaft installieren

Firefox (Release) installiert nur signierte Addons. Für den Eigengebrauch signiert man es „unlisted“ über AMO.
Es wird dabei nicht öffentlich gelistet:

1. API-Schlüssel anlegen: <https://addons.mozilla.org/developers/addon/api/key/>
2. `npx web-ext sign --channel=unlisted --api-key=… --api-secret=…`
3. Die erzeugte `.xpi` aus `web-ext-artifacts/` in Firefox öffnen.

Für ein Update die Version in `manifest.json` erhöhen und neu signieren.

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
