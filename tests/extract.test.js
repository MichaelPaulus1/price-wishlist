// Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const { parsePrice, detectCurrency, _internal } = require("../src/extract.js");
const { normalizeUrl, pctChange, isReduced } = require("../src/shared.js");

const { findProducts, chooseProduct, priceFromProduct, decodeEntities, stripCommentMarkers } = _internal;

test("parsePrice: German and English formats", () => {
  const cases = {
    "1.299,99 €": 1299.99,
    "€ 1.299,99": 1299.99,
    "$1,299.99": 1299.99,
    "19,99 €": 19.99,
    "19.99": 19.99,
    "19,-": 19,
    "99,– €": 99,
    "1.299 €": 1299,
    "1 299,00 €": 1299,
    "1 299,00 €": 1299,
    "CHF 1'299.50": 1299.5,
    "ab 49,90 €": 49.9,
    "12.5": 12.5,
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(parsePrice(input), expected, input);
});

test("parsePrice: structured values and junk", () => {
  assert.equal(parsePrice("49.900", true), 49.9);
  assert.equal(parsePrice(49.9), 49.9);
  assert.equal(parsePrice("0"), null);
  assert.equal(parsePrice(""), null);
  assert.equal(parsePrice("Ausverkauft"), null);
  assert.equal(parsePrice(null), null);
});

test("detectCurrency", () => {
  assert.equal(detectCurrency("19,99 €"), "EUR");
  assert.equal(detectCurrency("$5"), "USD");
  assert.equal(detectCurrency("CHF 12"), "CHF");
  assert.equal(detectCurrency("12 GBP"), "GBP");
  assert.equal(detectCurrency("12"), null);
});

const PAGE = "https://shop.example/p/jacke-123?color=blau";

test("JSON-LD: product inside @graph, related products ignored", () => {
  const ld = [{
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", name: "Shop" },
      {
        "@type": "Product",
        name: "Jacke",
        offers: { "@type": "Offer", price: "89.95", priceCurrency: "EUR", availability: "https://schema.org/InStock" },
        isRelatedTo: [{ "@type": "Product", name: "Mütze", offers: { price: "9.99" } }],
      },
    ],
  }];
  const products = findProducts(ld);
  assert.equal(products.length, 1);
  const p = chooseProduct(products, PAGE);
  assert.deepEqual(priceFromProduct(p, PAGE), { price: 89.95, currency: "EUR", availability: "in_stock", url: undefined });
});

test("JSON-LD: variant matching the page URL wins", () => {
  const group = {
    "@type": "ProductGroup",
    name: "Jacke",
    hasVariant: [
      { "@type": "Product", url: "https://shop.example/p/jacke-123?color=rot", offers: { price: 99, priceCurrency: "EUR" } },
      { "@type": "Product", url: "/p/jacke-123?color=blau", offers: { price: 79, priceCurrency: "EUR" } },
    ],
  };
  const p = chooseProduct(findProducts([group]), PAGE);
  assert.equal(priceFromProduct(p, PAGE).price, 79);
});

test("JSON-LD: AggregateOffer and priceSpecification", () => {
  assert.equal(priceFromProduct({ offers: { "@type": "AggregateOffer", lowPrice: "15.00", highPrice: "30" } }, PAGE).price, 15);
  const spec = {
    offers: {
      "@type": "Offer",
      priceSpecification: [
        { "@type": "UnitPriceSpecification", priceType: "https://schema.org/StrikethroughPrice", price: 120 },
        { "@type": "UnitPriceSpecification", price: 99, priceCurrency: "EUR" },
      ],
    },
  };
  assert.deepEqual(priceFromProduct(spec, PAGE).price, 99);
});

test("normalizeUrl", () => {
  assert.equal(
    normalizeUrl("https://www.amazon.de/Some-Title/dp/B0ABCDEFGH/ref=sr_1_1?keywords=x&th=1#reviews"),
    "https://www.amazon.de/dp/B0ABCDEFGH",
  );
  assert.equal(
    normalizeUrl("https://shop.example/p/1?color=blau&utm_source=mail&fbclid=abc#top"),
    "https://shop.example/p/1?color=blau",
  );
});

test("pctChange / isReduced", () => {
  assert.equal(Math.round(pctChange(100, 80)), -20);
  assert.equal(isReduced({ addedPrice: 100, currentPrice: 99.99 }), true);
  assert.equal(isReduced({ addedPrice: 100, currentPrice: 100 }), false);
});

test("decodeEntities decodes in one pass", () => {
  assert.equal(decodeEntities("Tom &amp; Jerry &quot;XL&quot; &#39;23"), 'Tom & Jerry "XL" \'23');
  assert.equal(decodeEntities("&amp;lt;b&amp;gt;"), "&lt;b&gt;");
  assert.equal(decodeEntities(null), null);
});

test("stripCommentMarkers", () => {
  assert.equal(stripCommentMarkers('  <!-- {"a":1} -->  '), '{"a":1}');
  assert.equal(stripCommentMarkers('{"a":"x-->y"}'), '{"a":"x-->y"}');
});
