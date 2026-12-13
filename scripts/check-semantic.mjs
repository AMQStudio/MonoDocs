#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOCS_ROOT = path.resolve(__dirname, "..");
const CONTENT_DIR = path.join(DOCS_ROOT, "content/docs");

const errors = [];

// 1. Check artifact consistency
const manifestPath = path.join(DOCS_ROOT, "public/manifest.json");
const archPath = path.join(DOCS_ROOT, "public/architecture.json");
const fileMapPath = path.join(DOCS_ROOT, "public/file-map.json");

if (!fs.existsSync(manifestPath) || !fs.existsSync(archPath) || !fs.existsSync(fileMapPath)) {
  errors.push("Missing public/{manifest,architecture,file-map}.json artifacts");
} else {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
  const arch = JSON.parse(fs.readFileSync(archPath, "utf-8"));
  const fileMap = JSON.parse(fs.readFileSync(fileMapPath, "utf-8"));

  if (manifest.eligible_file_count !== fileMap.eligible_file_count) {
    errors.push(
      `eligible_file_count mismatch: manifest (${manifest.eligible_file_count}) != file-map (${fileMap.eligible_file_count})`,
    );
  }
  if (arch.invariants_count < 12) {
    errors.push(`Expected at least 12 architecture invariants, found ${arch.invariants_count}`);
  }
}

// 2. Collect all files under content/docs
const enDocs = new Set();
const idDocs = new Set();
const enMetas = new Set();
const idMetas = new Set();
const validRoutes = new Set(["/docs", "/id/docs"]);

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    const rel = path.relative(CONTENT_DIR, full).replaceAll(path.sep, "/");
    if (entry.name === "meta.json") {
      enMetas.add(rel);
    } else if (entry.name === "meta.id.json") {
      idMetas.add(rel);
    } else if (entry.name.endsWith(".id.mdx") || entry.name.endsWith(".id.md")) {
      const base = rel.replace(/\.id\.(mdx|md)$/, "");
      idDocs.add(base);
      const slug = base.replace(/(^|\/)index$/, "");
      validRoutes.add(`/id/docs${slug ? `/${slug}` : ""}`);
      if (base.endsWith("/index")) validRoutes.add(`/id/docs/${base}`);
    } else if (entry.name.endsWith(".mdx") || entry.name.endsWith(".md")) {
      const base = rel.replace(/\.(mdx|md)$/, "");
      enDocs.add(base);
      const slug = base.replace(/(^|\/)index$/, "");
      validRoutes.add(`/docs${slug ? `/${slug}` : ""}`);
      if (base.endsWith("/index")) validRoutes.add(`/docs/${base}`);
    }
  }
}

walk(CONTENT_DIR);

// 3. EN/ID parity
for (const base of enDocs) {
  if (!idDocs.has(base)) {
    errors.push(`EN/ID parity: missing Indonesian translation '${base}.id.mdx'`);
  }
}
for (const base of idDocs) {
  if (!enDocs.has(base)) {
    errors.push(`EN/ID parity: missing English source '${base}.mdx'`);
  }
}
for (const m of enMetas) {
  const idm = m.replace(/meta\.json$/, "meta.id.json");
  if (!idMetas.has(idm)) {
    errors.push(`Meta parity: missing '${idm}'`);
  }
}
for (const idm of idMetas) {
  const enm = idm.replace(/meta\.id\.json$/, "meta.json");
  if (!enMetas.has(enm)) {
    errors.push(`Meta parity: missing '${enm}'`);
  }
}

// 4. Validate meta.json JSON syntax + page references + Mermaid + links
const PRIVATE_BODY_RE =
  /\b(mono-home-guard-prototype|guard:door|a2a-bridge|ros2-bridge|sim-actuator|experimental-bodies)\b/;
const STATIC_PREFIXES = [
  "/manifest.json",
  "/architecture.json",
  "/file-map.json",
  "/llms.txt",
  "/llms-full.txt",
  "/llms.mdx",
  "/mcp",
  "/api/",
  "/brand/",
];

function checkMdxFile(full, isId) {
  const rel = path.relative(DOCS_ROOT, full).replaceAll(path.sep, "/");
  const raw = fs.readFileSync(full, "utf-8");

  if (!rel.startsWith("content/docs/dev/file-atlas/")) {
    const privMatch = raw.match(PRIVATE_BODY_RE);
    if (privMatch) {
      errors.push(`${rel}: contains private/unpublished experimental body reference '${privMatch[1]}'`);
    }
  }

  // Mermaid fences check
  const fenceMatches = raw.match(/```mermaid[\s\S]*?```/g) || [];
  const openMermaid = (raw.match(/```mermaid\b/g) || []).length;
  if (openMermaid > fenceMatches.length) {
    errors.push(`${rel}: unclosed mermaid code fence`);
  }
  for (const block of fenceMatches) {
    const inner = block.replace(/^```mermaid\s*/, "").replace(/```$/, "").trim();
    if (!inner) errors.push(`${rel}: empty mermaid diagram`);
  }

  // Internal link check outside code blocks
  const withoutCode = raw.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
  const linkRe = /\[[^\]]+\]\((\/(?:id\/)?docs[^)#?\s]*)/g;
  let lm;
  while ((lm = linkRe.exec(withoutCode)) !== null) {
    const target = lm[1].replace(/\/+$/, "");
    if (STATIC_PREFIXES.some((p) => target.startsWith(p))) continue;
    if (!validRoutes.has(target)) {
      errors.push(`${rel}: broken internal docs link '${target}'`);
    }
    if (isId && target.startsWith("/docs/")) {
      errors.push(`${rel}: Indonesian doc links to English path '${target}' instead of '/id${target}'`);
    }
  }
}

for (const base of enDocs) {
  const f = fs.existsSync(path.join(CONTENT_DIR, `${base}.mdx`))
    ? path.join(CONTENT_DIR, `${base}.mdx`)
    : path.join(CONTENT_DIR, `${base}.md`);
  checkMdxFile(f, false);
}
for (const base of idDocs) {
  const f = fs.existsSync(path.join(CONTENT_DIR, `${base}.id.mdx`))
    ? path.join(CONTENT_DIR, `${base}.id.mdx`)
    : path.join(CONTENT_DIR, `${base}.id.md`);
  checkMdxFile(f, true);
}

for (const m of [...enMetas, ...idMetas]) {
  const full = path.join(CONTENT_DIR, m);
  try {
    const parsed = JSON.parse(fs.readFileSync(full, "utf-8"));
    const dir = path.dirname(full);
    if (Array.isArray(parsed.pages)) {
      for (const p of parsed.pages) {
        if (typeof p !== "string" || p.startsWith("---") || p.startsWith("...")) continue;
        const clean = p.replace(/^!/, "");
        const exists =
          fs.existsSync(path.join(dir, `${clean}.mdx`)) ||
          fs.existsSync(path.join(dir, `${clean}.md`)) ||
          fs.existsSync(path.join(dir, clean));
        if (!exists) {
          errors.push(`content/docs/${m}: page entry '${p}' not found in directory`);
        }
      }
    }
  } catch (err) {
    errors.push(`content/docs/${m}: invalid JSON (${err.message})`);
  }
}

if (errors.length > 0) {
  console.error("check-semantic FAILED:");
  for (const e of errors.slice(0, 60)) console.error(`  - ${e}`);
  if (errors.length > 60) console.error(`  ... and ${errors.length - 60} more`);
  process.exit(1);
}

console.log(
  `check-semantic: OK (${enDocs.size} EN + ${idDocs.size} ID pages, ${enMetas.size} meta pairs, all internal links & Mermaid fences valid)`,
);
