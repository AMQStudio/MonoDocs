#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOCS_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(
  process.env.MONOHARNESS_ROOT || "/home/muqsith/Projects/Mono/MonoHarness",
);

const args = new Set(process.argv.slice(2));
const strictHash = args.has("--strict-hash");
const fixHashes = args.has("--fix-hashes");

const DENIED_RE = [
  /(^|\/)lab\/scenarios\/sealed(\/|$)/i,
  /(^|\/)key\.txt$/i,
  /(^|\/)\.env(\.|$)/i,
  /\.key$/i,
  /\.pem$/i,
];

function parseFrontmatter(raw) {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return null;
  const fmText = m[1];
  const body = m[2];
  const data = {};
  let currentListKey = null;

  for (const line of fmText.split("\n")) {
    const listMatch = line.match(/^\s+-\s+(.+)$/);
    if (listMatch && currentListKey) {
      data[currentListKey].push(
        listMatch[1].trim().replace(/^["']|["']$/g, ""),
      );
      continue;
    }
    const kv = line.match(/^([a-z_]+):\s*(.*)$/);
    if (kv) {
      const key = kv[1];
      const val = kv[2].trim();
      if (val === "") {
        data[key] = [];
        currentListKey = key;
      } else {
        data[key] = val.replace(/^["']|["']$/g, "");
        currentListKey = null;
      }
    }
  }
  return { fmText, body, data };
}

const manifestPath = path.join(DOCS_ROOT, "public/manifest.json");
const manifest = fs.existsSync(manifestPath)
  ? JSON.parse(fs.readFileSync(manifestPath, "utf-8"))
  : null;
const expectedCommit = manifest?.build_commit;
const hasMonoHarness = fs.existsSync(REPO_ROOT);

const errors = [];
const warnings = [];
let checked = 0;

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    if (!entry.name.endsWith(".mdx") && !entry.name.endsWith(".md")) continue;
    checked += 1;
    const rel = path.relative(DOCS_ROOT, full).replaceAll(path.sep, "/");
    const raw = fs.readFileSync(full, "utf-8");
    const parsed = parseFrontmatter(raw);
    if (!parsed) {
      errors.push(`${rel}: missing YAML frontmatter`);
      continue;
    }
    const { data, body } = parsed;
    for (const req of [
      "title",
      "description",
      "version",
      "verified_commit",
      "last_verified",
      "status",
    ]) {
      if (!data[req]) errors.push(`${rel}: missing frontmatter field '${req}'`);
    }

    if (expectedCommit && data.verified_commit !== expectedCommit) {
      errors.push(
        `${rel}: verified_commit (${data.verified_commit}) != manifest build_commit (${expectedCommit})`,
      );
    }

    const sources = Array.isArray(data.source_files) ? data.source_files : [];
    if (sources.length === 0) {
      warnings.push(`${rel}: empty source_files array`);
    }
    for (const sf of sources) {
      if (DENIED_RE.some((re) => re.test(sf))) {
        errors.push(`${rel}: source_files references forbidden path '${sf}'`);
      } else if (hasMonoHarness && !fs.existsSync(path.join(REPO_ROOT, sf))) {
        errors.push(`${rel}: source_files path does not exist in MonoHarness: '${sf}'`);
      }
    }

    const normalizedBody = body.trim() ? `${body.trim()}\n` : "";
    const actualHash = crypto
      .createHash("sha256")
      .update(normalizedBody)
      .digest("hex");
    if (!data.content_hash || data.content_hash === "pending") {
      if (fixHashes) {
        const updated = raw.replace(
          /^content_hash:\s*.*$/m,
          `content_hash: "${actualHash}"`,
        );
        fs.writeFileSync(full, updated);
      } else if (strictHash) {
        errors.push(`${rel}: content_hash is '${data.content_hash || "missing"}'`);
      } else {
        warnings.push(`${rel}: content_hash is '${data.content_hash || "missing"}'`);
      }
    } else if (data.content_hash !== actualHash) {
      if (fixHashes) {
        const updated = raw.replace(
          /^content_hash:\s*.*$/m,
          `content_hash: "${actualHash}"`,
        );
        fs.writeFileSync(full, updated);
      } else if (strictHash) {
        errors.push(
          `${rel}: content_hash mismatch (stored ${data.content_hash.slice(0, 12)} != actual ${actualHash.slice(0, 12)})`,
        );
      } else {
        warnings.push(
          `${rel}: content_hash mismatch (stored ${data.content_hash.slice(0, 12)} != actual ${actualHash.slice(0, 12)}; run --fix-hashes)`,
        );
      }
    }
  }
}

walk(path.join(DOCS_ROOT, "content/docs"));

for (const w of warnings) console.warn(`WARN: ${w}`);
if (errors.length > 0) {
  console.error("check-stale FAILED:");
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(
  `check-stale: OK (${checked} doc pages checked, ${warnings.length} warnings)`,
);
