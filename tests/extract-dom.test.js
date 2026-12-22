// Extraction on real DOM structures (linkedom). Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseHTML } = require("linkedom");
const { extract, _internal } = require("../src/extract.js");

const doc = (html) => parseHTML(`<!DOCTYPE html><html><head></head><body>${html}</body></html>`).document;

// Amazon price as served in Dec 2026: screen-reader copy empty, visible price split up.
const splitPrice = (whole, fraction, extraClass = "") =>
  `<span class="a-price aok-align-center ${extraClass}"><span class="a-offscreen"> </span>` +
  `<span aria-hidden="true"><span class="a-price-whole">${whole}<span class="a-price-decimal">,</span></span>` +
  `<span class="a-price-fraction">${fraction}</span><span class="a-price-symbol">€</span></span></span>`;

// "Berücksichtige diese alternativen Artikel" sits above the buy box and carries the
// same price classes; it caused the X30 to be tracked at 409,99 instead of 679,99.
const AMAZON = `
  <div id="CardInstanceWGrh5kVerIZWjr6AaTKhvQ"><a class="a-link-normal">Canon IXUS 285 HS</a>
    <span class="a-price aok-align-center"><span class="a-offscreen">409,99€</span>
      <span aria-hidden="true"><span class="a-price-whole">409<span class="a-price-decimal">,</span></span><span class="a-price-fraction">99</span><span class="a-price-symbol">€</span></span></span>
  </div>
  <div id="corePriceDisplay_desktop_feature_div">
    <span id="apex-pricetopay-accessibility-label" class="aok-offscreen"> 679,99 € </span>
    ${splitPrice("679", "99", "priceToPay")}
  </div>
  <div id="usedBuySection"><span class="offer-price">679,99 €</span></div>`;
const AMAZON_URL = "https://www.amazon.de/dp/B00N2X804A";
// The selector the old picker stored for amazon.de: first match only, no anchor.
const OLD_PICK = "span.a-price.aok-align-center > span:nth-of-type(2)";

test("Amazon: buy-box price despite an 'alternative items' price above it", () => {
  const r = extract(doc(AMAZON), AMAZON_URL);
  assert.equal(r.price, 679.99);
  assert.equal(r.currency, "EUR");
  assert.equal(r.source, "site");
});

test("Amazon: built-in rules win over a shop-wide picked selector", () => {
  assert.equal(extract(doc(AMAZON), AMAZON_URL, { host: OLD_PICK }).price, 679.99);
  assert.equal(extract(doc(AMAZON), AMAZON_URL, OLD_PICK).price, 679.99); // legacy string form
});

test("a selector picked for this item wins over everything", () => {
  const r = extract(doc(AMAZON), AMAZON_URL, { item: "#usedBuySection .offer-price", host: OLD_PICK });
  assert.equal(r.price, 679.99);
  assert.equal(r.source, "selector");
});

test("Amazon: only the used offer is left", () => {
  const html = '<div id="usedBuySection"><span class="a-text-bold">Kaufen Gebraucht :</span><span class="offer-price">1.249,00 €</span></div>';
  assert.equal(extract(doc(html), AMAZON_URL).price, 1249);
});

test("textOf: split prices, thousands, offscreen copy", () => {
  const { textOf } = _internal;
  const first = (html) => doc(html).querySelector(".a-price, span");
  assert.equal(textOf(first(splitPrice("1.299", "00"))), "1.299,00 €");
  assert.equal(textOf(first('<span class="a-price"><span class="a-offscreen">49,99 €</span><span class="a-price-whole">49</span></span>')), "49,99 €");
  assert.equal(textOf(first('<span content="19.99">19,99 €</span>')), "19.99");
});

test("other shops: picked selector before JSON-LD", () => {
  const html = `<script type="application/ld+json">{"@type":"Product","name":"Jacke","offers":{"price":"99.00","priceCurrency":"EUR"}}</script>
    <div class="buy"><span class="price">79,00 €</span></div>`;
  const url = "https://shop.example/jacke";
  assert.equal(extract(doc(html), url).price, 99);
  assert.equal(extract(doc(html), url, { host: ".buy .price" }).price, 79);
});
