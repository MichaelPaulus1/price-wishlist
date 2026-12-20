#!/usr/bin/env node
// Usage: node scripts/updates-json.mjs <signed .xpi>  > updates.json
// Writes the Firefox update manifest for the version in manifest.json. The
// .xpi must be attached to the GitHub release v<version> under the same name.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename } from "node:path";

const xpi = process.argv[2];
if (!xpi) {
  console.error("Usage: node scripts/updates-json.mjs <file.xpi>");
  process.exit(1);
}
const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
const { id, strict_min_version } = manifest.browser_specific_settings.gecko;
const repo = process.env.GITHUB_REPOSITORY || "MichaelPaulus1/price-wishlist";
const hash = createHash("sha256").update(readFileSync(xpi)).digest("hex");

const updates = {
  addons: {
    [id]: {
      updates: [{
        version: manifest.version,
        update_link: `https://github.com/${repo}/releases/download/v${manifest.version}/${basename(xpi)}`,
        update_hash: `sha256:${hash}`,
        applications: { gecko: { strict_min_version } },
      }],
    },
  },
};
console.log(JSON.stringify(updates, null, 2));
