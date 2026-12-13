#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOCS_ROOT = path.resolve(__dirname, "..");

const manifestPath = path.join(DOCS_ROOT, "public/manifest.json");
if (!fs.existsSync(manifestPath)) {
  console.error("public/manifest.json missing; run scripts/sync-from-repo.mjs first.");
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
const cliCommands = manifest.cli_commands?.commands ?? [];

const targets = [
  path.join(DOCS_ROOT, "content/docs/user/08-cli-reference/index.mdx"),
  path.join(DOCS_ROOT, "content/docs/user/08-cli-reference/index.id.mdx"),
];

const errors = [];
const warnings = [];

for (const file of targets) {
  const rel = path.relative(DOCS_ROOT, file).replaceAll(path.sep, "/");
  if (!fs.existsSync(file)) {
    warnings.push(`${rel} not yet authored (skipping until docs-user writes CLI reference)`);
    continue;
  }
  const text = fs.readFileSync(file, "utf-8");
  for (const cmd of cliCommands) {
    if (!text.includes(cmd.name)) {
      errors.push(`${rel}: missing CLI top-level command '${cmd.name}'`);
    }
    for (const flag of cmd.flags ?? []) {
      if (flag.flag && !text.includes(flag.flag)) {
        errors.push(`${rel}: missing flag '${flag.flag}' for command '${cmd.name}'`);
      }
    }
  }
}

for (const w of warnings) console.warn(`WARN: ${w}`);
if (errors.length > 0) {
  console.error("check-cli-sync FAILED:");
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(
  `check-cli-sync: OK (${cliCommands.length} CLI commands verified against reference docs)`,
);
