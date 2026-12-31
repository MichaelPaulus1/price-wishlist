// The audit exceptions must stay narrow. Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");

const report = (name, severity, id) => ({
  metadata: { vulnerabilities: {} },
  vulnerabilities: { [name]: { via: [{ severity, url: `https://github.com/advisories/${id}`, title: "x" }] }, parent: { via: [name] } },
});
const EXC = [{ id: "GHSA-a", package: "domutils", until: "2027-03-31" }];

test("audit gate: only the listed advisory passes, and only until it expires", async () => {
  const { evaluate } = await import("../scripts/audit-gate.mjs");
  const blocked = (r, day = "2027-03-31") => evaluate(r, EXC, day).blocking.length;
  assert.equal(blocked(report("domutils", "high", "GHSA-a")), 0);
  assert.equal(blocked(report("domutils", "high", "GHSA-a"), "2027-04-01"), 1);
  assert.equal(blocked(report("domutils", "high", "GHSA-b")), 1);
  assert.equal(blocked(report("other", "critical", "GHSA-a")), 1);
  assert.equal(blocked(report("other", "moderate", "GHSA-b")), 0);
});

test("audit gate: a failed audit is an error, not a pass", async () => {
  const { evaluate } = await import("../scripts/audit-gate.mjs");
  assert.throws(() => evaluate({ error: { code: "ENOAUDIT" } }, EXC, "2027-01-01"));
  assert.throws(() => evaluate({}, EXC, "2027-01-01"));
});
