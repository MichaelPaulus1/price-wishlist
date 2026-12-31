#!/usr/bin/env node
// Usage: npm audit --json | node scripts/audit-gate.mjs
// Fails on every advisory of severity high or critical, like
// `npm audit --audit-level=high`, except the ones listed here until they expire.
// Anything that is not a complete audit report fails too.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Only for advisories without a usable fix that can't be exploited in our build.
const DOMUTILS = "cheerio 1.2.0 (web-ext) needs domutils 3.x, only 4.1.0 is patched; DoS by crafted HTML, CI parses only our own files";
export const EXCEPTIONS = [
  { id: "GHSA-42h4-gpjh-8xhf", package: "domutils", until: "2027-03-31", reason: DOMUTILS },
  { id: "GHSA-67qx-9g9r-35qr", package: "domutils", until: "2027-03-31", reason: DOMUTILS },
];

export function evaluate(report, exceptions, today) {
  if (!report || report.error || !report.vulnerabilities || !report.metadata?.vulnerabilities) {
    throw new Error("Not a complete npm audit report: " + JSON.stringify(report?.error ?? null));
  }
  const blocking = [], excepted = [];
  for (const [name, vuln] of Object.entries(report.vulnerabilities)) {
    for (const via of vuln.via) {
      if (typeof via === "string" || !["high", "critical"].includes(via.severity)) continue; // string: caused by another package in the list
      const id = via.url.split("/").pop();
      const ok = exceptions.some((e) => e.id === id && e.package === name && today <= e.until);
      (ok ? excepted : blocking).push(`${name} ${via.severity} ${id}: ${via.title}`);
    }
  }
  return { blocking, excepted };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const today = new Date().toISOString().slice(0, 10);
  const { blocking, excepted } = evaluate(JSON.parse(readFileSync(0, "utf8")), EXCEPTIONS, today);
  for (const line of excepted) console.log(`excepted  ${line}`);
  for (const line of blocking) console.error(`BLOCKING  ${line}`);
  if (blocking.length) process.exit(1);
  console.log("No blocking advisories.");
}
