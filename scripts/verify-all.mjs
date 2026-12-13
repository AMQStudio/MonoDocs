#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOCS_ROOT = path.resolve(__dirname, "..");

const checks = [
  ["scripts/check-secrets.mjs"],
  ["scripts/check-stale.mjs"],
  ["scripts/check-cli-sync.mjs"],
  ["scripts/check-semantic.mjs"],
];

let failed = false;
for (const [script, ...args] of checks) {
  try {
    execFileSync("node", [path.join(DOCS_ROOT, script), ...args], {
      cwd: DOCS_ROOT,
      stdio: "inherit",
    });
  } catch {
    failed = true;
  }
}

if (failed) {
  console.error("\nverify-all: FAILED");
  process.exit(1);
}

console.log("\nverify-all: ALL CHECKS PASSED");
