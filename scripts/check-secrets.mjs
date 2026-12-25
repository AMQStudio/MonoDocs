#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOCS_ROOT = path.resolve(__dirname, "..");

const SKIP_DIRS = new Set([".git", "node_modules", ".next", ".source"]);

const FORBIDDEN_FILENAMES = [
  /^\.env(\..+)?$/i,
  /^key\.txt$/i,
  /\.key$/i,
  /\.pem$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /^secrets\.toml$/i,
  /^credentials\.json$/i,
];

const SECRET_PATTERNS = [
  { name: "private-key-block", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: "github-pat", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{25,}\b/ },
  { name: "github-fine-pat", re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/ },
  { name: "google-api-key", re: /\bAIza[0-9A-Za-z\-_]{32,}\b/ },
  { name: "slack-token", re: /\bxox[baprs]-[0-9A-Za-z-]{20,}\b/ },
  { name: "openai-like-key", re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9]{32,}\b/ },
];

const DENIED_ARTIFACT_PATHS = [
  /(^|\/)lab\/scenarios\/sealed(\/|$)/i,
  /(^|\/)key\.txt$/i,
  /(^|\/)\.env(\.|$)/i,
  /\.key$/i,
  /\.pem$/i,
];

const findings = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(DOCS_ROOT, full).replaceAll(path.sep, "/");

    if (entry.isDirectory()) {
      walk(full);
      continue;
    }

    if (FORBIDDEN_FILENAMES.some((re) => re.test(entry.name))) {
      findings.push(`Forbidden file present: ${rel}`);
      continue;
    }

    const stat = fs.statSync(full);
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) continue;

    const ext = path.extname(entry.name).toLowerCase();
    if ([".svg", ".png", ".jpg", ".jpeg", ".woff2", ".ico"].includes(ext)) continue;

    const text = fs.readFileSync(full, "utf-8");
    for (const pat of SECRET_PATTERNS) {
      if (pat.re.test(text)) {
        findings.push(`Secret pattern (${pat.name}) matched in ${rel}`);
      }
    }
  }
}

walk(DOCS_ROOT);

// Verify public artifacts contain zero denied MonoHarness paths
for (const artifact of ["public/file-map.json", "public/manifest.json"]) {
  const full = path.join(DOCS_ROOT, artifact);
  if (!fs.existsSync(full)) continue;
  const data = JSON.parse(fs.readFileSync(full, "utf-8"));
  if (Array.isArray(data.files)) {
    for (const f of data.files) {
      if (DENIED_ARTIFACT_PATHS.some((re) => re.test(f.path))) {
        findings.push(`Denied path leaked into ${artifact}: ${f.path}`);
      }
    }
  }
}

if (findings.length > 0) {
  console.error("Secret check FAILED:");
  for (const f of findings) console.error(`  - ${f}`);
  process.exit(1);
}

console.log("check-secrets: OK (0 secret leaks, 0 denied paths)");
