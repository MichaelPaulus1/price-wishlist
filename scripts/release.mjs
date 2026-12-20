#!/usr/bin/env node
// Usage: node scripts/release.mjs 0.3.0  (or: npm run release -- 0.3.0)
// Sets the version in manifest.json, package.json and package-lock.json,
// runs the tests, commits, tags v<version> and pushes. CI then signs the
// add-on on AMO and attaches the .xpi to a GitHub release.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version || "")) {
  console.error("Usage: node scripts/release.mjs <major.minor.patch>");
  process.exit(1);
}
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: "inherit" });
const out = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();

if (out("git", "status", "--porcelain")) {
  console.error("Working tree is not clean – commit or stash first.");
  process.exit(1);
}
if (out("git", "rev-parse", "--abbrev-ref", "HEAD") !== "main") {
  console.error("Releases are made from main.");
  process.exit(1);
}
const current = JSON.parse(readFileSync("manifest.json", "utf8")).version;
const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};
if (!newer(version, current)) {
  console.error(`${version} must be higher than the current version ${current} (AMO never accepts a version twice).`);
  process.exit(1);
}

// manifest.json: replace in place to keep its hand formatting
const manifest = readFileSync("manifest.json", "utf8");
writeFileSync("manifest.json", manifest.replace(/"version":\s*"[^"]+"/, `"version": "${version}"`));

for (const file of ["package.json", "package-lock.json"]) {
  const data = JSON.parse(readFileSync(file, "utf8"));
  data.version = version;
  if (data.packages?.[""]) data.packages[""].version = version;
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}

run("node", "--test", "tests/");
run("git", "commit", "-am", `Release v${version}`);
run("git", "tag", "-a", `v${version}`, "-m", `v${version}`);
run("git", "push", "--atomic", "origin", "main", `v${version}`);
console.log(`\nv${version} pushed – CI signs it and creates the GitHub release.`);
