// When does a price deserve an alert? Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateAlert, resetAlert, isDeal, DEFAULT_SETTINGS } = require("../src/shared.js");

/** Feed a sequence of prices into one item and collect the alerts. */
function run(prices, { pct = 10, item = { addedPrice: 100 } } = {}) {
  return prices.map((p) => {
    item.currentPrice = p;
    return evaluateAlert(item, pct);
  });
}

test("default threshold is 10 %", () => assert.equal(DEFAULT_SETTINGS.minDropPct, 10));

test("small drops stay quiet, the threshold itself counts", () => {
  assert.deepEqual(run([100, 97, 90.02, 90]), [null, null, null, "drop"]);
});

test("a slow slide adds up", () => {
  assert.deepEqual(run([96, 93, 89.9]), [null, null, "drop"]);
});

test("rise and return to the old price is no drop", () => {
  assert.deepEqual(run([130, 100, 95]), [null, null, null]);
});

test("the same offer is reported once, again only after another 10 %", () => {
  assert.deepEqual(run([90, 90, 88, 91, 90, 81, 80]), ["drop", null, null, null, null, "drop", null]);
});

test("a new offer after the old one ended is reported again", () => {
  assert.deepEqual(run([85, 100, 85]), ["drop", null, "drop"]);
  assert.deepEqual(run([90, 91, 90, 92, 89.5]), ["drop", null, null, null, null], "wobbling around the limit");
});

test("0 = any drop, but not repeatedly for the same price", () => {
  assert.deepEqual(run([100, 99.5, 99.5, 99, 100, 99], { pct: 0 }), [null, "drop", null, "drop", null, "drop"]);
});

test("target price alerts below the threshold, once", () => {
  const item = { addedPrice: 100, targetPrice: 95 };
  assert.deepEqual(run([96, 95, 94, 96, 95, 100, 95], { item }), [null, "target", null, null, null, null, "target"]);
});

test("target and threshold reached together: one alert", () => {
  const item = { addedPrice: 100, targetPrice: 88 };
  assert.deepEqual(run([90, 87, 87], { item }), ["drop", "target", null]);
});

test("resetAlert forgets an alert about a wrong price without raising a new one", () => {
  const item = { addedPrice: 679.99 };
  assert.deepEqual(run([409.99], { item }), ["drop"]);
  item.currentPrice = 679.99;
  resetAlert(item, 10);
  assert.deepEqual(run([600], { item }), ["drop"]);
  resetAlert(item, 10);
  assert.deepEqual(run([600], { item }), [null]);
});

test("isDeal drives the badge: threshold or target price", () => {
  assert.equal(isDeal({ addedPrice: 100, currentPrice: 95 }, 10), false);
  assert.equal(isDeal({ addedPrice: 100, currentPrice: 90 }, 10), true);
  assert.equal(isDeal({ addedPrice: 100, currentPrice: 95, targetPrice: 96 }, 10), true);
  assert.equal(isDeal({ addedPrice: 100, currentPrice: 100 }, 0), false);
});
