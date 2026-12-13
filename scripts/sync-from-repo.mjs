#!/usr/bin/env node
/**
 * sync-from-repo.mjs
 *
 * Allowlist-first static-analysis ingestion pipeline over MonoHarness.
 * Generates:
 *   - public/manifest.json
 *   - public/architecture.json
 *   - public/file-map.json
 *   - content/docs/dev/file-atlas/{*.mdx,*.id.mdx,meta.json,meta.id.json}
 *
 * NEVER reads or ingests:
 *   - lab/scenarios/sealed/
 *   - key.txt
 *   - .env*
 *   - *.key, *.pem, *.p12, *.pfx, secrets.toml
 */

import { execFileSync, execSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOCS_ROOT = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
const repoArgIdx = args.indexOf("--repo");
const REPO_ROOT = path.resolve(
  repoArgIdx !== -1 && args[repoArgIdx + 1]
    ? args[repoArgIdx + 1]
    : process.env.MONOHARNESS_ROOT || "/home/muqsith/Projects/Mono/MonoHarness",
);

// Hard denylist — evaluated BEFORE allowlist, zero exceptions.
const DENY_PATTERNS = [
  /(^|\/)lab\/scenarios\/sealed(\/|$)/i,
  /(^|\/)key\.txt$/i,
  /(^|\/)\.env(\.|$)/i,
  /\.key$/i,
  /\.pem$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /(^|\/)secrets\.toml$/i,
  /(^|\/)credentials\.json$/i,
];

// Allowlist-first ingestion policy.
const ALLOW_EXACT = new Set([
  "AGENTS.md",
  "ARCHITECTURE.md",
  "CLAUDE.md",
  "CONTRIBUTING.md",
  "Cargo.lock",
  "Cargo.toml",
  "LICENSE",
  "README.md",
  "RESEARCH.md",
  "SECURITY.md",
  "TRADEMARK.md",
  "deny.toml",
  "justfile",
  "rust-toolchain.toml",
  "rustfmt.toml",
  ".gitignore",
  ".gitleaks.toml",
  "lab/datasets.manifest.example.toml",
]);

const ALLOW_PREFIXES = [
  "crates/",
  "docs/",
  "openspec/",
  "research/",
  "prior/",
  "examples/",
  "fuzz/",
  "scripts/",
  "assets/",
  ".github/",
  ".agents/",
  ".claude/",
  "lab/adapters/",
  "lab/profiles/",
  "lab/scenarios/development/",
  "lab/scenarios/validation/",
];

function isDenied(relPath) {
  return DENY_PATTERNS.some((re) => re.test(relPath));
}

function isAllowed(relPath) {
  if (isDenied(relPath)) return false;
  if (ALLOW_EXACT.has(relPath)) return true;
  return ALLOW_PREFIXES.some((prefix) => relPath.startsWith(prefix));
}

function sha256(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function escapeMdxText(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("{", "\\{")
    .replaceAll("}", "\\}")
    .replaceAll("|", "\\|");
}

function escapeAttr(str) {
  return String(str).replaceAll('"', "&quot;");
}

function getGitHead() {
  return execFileSync("git", ["-C", REPO_ROOT, "rev-parse", "HEAD"], {
    encoding: "utf-8",
  }).trim();
}

function getGitHeadDate() {
  return execFileSync(
    "git",
    ["-C", REPO_ROOT, "show", "-s", "--format=%cs", "HEAD"],
    { encoding: "utf-8" },
  ).trim();
}

function getGitTrackedFiles() {
  const raw = execFileSync("git", ["-C", REPO_ROOT, "ls-files", "-z"], {
    encoding: "utf-8",
    maxBuffer: 32 * 1024 * 1024,
  });
  return raw
    .split("\0")
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

function getCargoMetadata() {
  const cmd = `source "$HOME/.cargo/env" && cargo metadata --manifest-path "${path.join(
    REPO_ROOT,
    "Cargo.toml",
  )}" --no-deps --format-version 1`;
  const raw = execSync(cmd, {
    shell: "/bin/bash",
    encoding: "utf-8",
    maxBuffer: 32 * 1024 * 1024,
  });
  return JSON.parse(raw);
}

function extractRustPubSymbols(filePath) {
  const text = fs.readFileSync(filePath, "utf-8");
  const symbols = [];
  const seen = new Set();
  const re =
    /^\s*pub(?:\s*\(\s*crate\s*\))?\s+(?:async\s+|unsafe\s+|const\s+)?(fn|struct|enum|trait|type|const|static|mod)\s+([A-Za-z_][A-Za-z0-9_]*)/gm;
  let m;
  while ((m = re.exec(text)) !== null) {
    // Only index true `pub` items for external API clarity
    if (m[0].includes("pub(")) continue;
    const entry = `${m[1]} ${m[2]}`;
    if (!seen.has(entry)) {
      seen.add(entry);
      symbols.push(entry);
    }
  }
  return symbols;
}

function parseOpenSpecIndex() {
  const indexPath = path.join(REPO_ROOT, "openspec/specs/INDEX.md");
  const content = fs.readFileSync(indexPath, "utf-8");
  const domains = [];
  const specToDomain = new Map();
  let currentDomain = null;

  for (const line of content.split("\n")) {
    const domMatch = line.match(/^##\s+\d+\.\s+`([^`]+)`\s+\((\d+)\)/);
    if (domMatch) {
      currentDomain = {
        id: domMatch[1],
        declared_count: Number(domMatch[2]),
        description: "",
        specs: [],
      };
      domains.push(currentDomain);
      continue;
    }
    if (currentDomain && !currentDomain.description && line.trim() && !line.startsWith("-")) {
      currentDomain.description = line.trim();
      continue;
    }
    const specMatch = line.match(/^-\s+\[`([^`]+)`\]\(([^)]+)\)/);
    if (specMatch && currentDomain) {
      currentDomain.specs.push({
        name: specMatch[1],
        path: `openspec/specs/${specMatch[2]}`,
      });
      specToDomain.set(specMatch[1], currentDomain.id);
    }
  }
  return { domains, specToDomain };
}

function parseCliCommands() {
  const libPath = path.join(REPO_ROOT, "crates/cli/src/lib.rs");
  const src = fs.readFileSync(libPath, "utf-8");

  const topCommands = [];
  const enumMatch = src.match(/pub enum Commands\s*\{([\s\S]*?)\n\}/);
  if (enumMatch) {
    const body = enumMatch[1];
    let docLines = [];
    for (const line of body.split("\n")) {
      const trimmed = line.trim();
      if (trimmed.startsWith("///")) {
        docLines.push(trimmed.replace(/^\/\/\/\s?/, ""));
      } else {
        const varMatch = trimmed.match(/^([A-Za-z0-9_]+)(?:\(([A-Za-z0-9_]+)\))?,/);
        if (varMatch) {
          const variant = varMatch[1];
          const argsStruct = varMatch[2] || null;
          const kebab = variant
            .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
            .toLowerCase();
          topCommands.push({
            name: kebab,
            variant,
            args_struct: argsStruct,
            description: docLines.join(" ").trim(),
          });
          docLines = [];
        } else if (trimmed === "") {
          docLines = [];
        }
      }
    }
  }

  // Extract flags for each Args struct
  const structFlags = {};
  const structRe = /pub struct ([A-Za-z0-9_]+Args)\s*\{([\s\S]*?)\n\}/g;
  let sm;
  while ((sm = structRe.exec(src)) !== null) {
    const structName = sm[1];
    const body = sm[2];
    const flags = [];
    let pendingDoc = [];
    let pendingLong = null;
    for (const line of body.split("\n")) {
      const t = line.trim();
      if (t.startsWith("///")) {
        pendingDoc.push(t.replace(/^\/\/\/\s?/, ""));
      } else if (t.startsWith("#[arg(")) {
        const longMatch = t.match(/long\s*=\s*"([^"]+)"/);
        if (longMatch) {
          pendingLong = `--${longMatch[1]}`;
        } else if (/\blong\b/.test(t)) {
          pendingLong = "__FIELD__";
        }
      } else {
        const fieldMatch = t.match(/^pub\s+([a-z0-9_]+):\s*([^,]+),/);
        if (fieldMatch) {
          const fieldName = fieldMatch[1];
          let flagName = pendingLong;
          if (flagName === "__FIELD__") {
            flagName = `--${fieldName.replaceAll("_", "-")}`;
          }
          flags.push({
            field: fieldName,
            flag: flagName,
            type: fieldMatch[2].trim(),
            description: pendingDoc.join(" ").trim(),
          });
          pendingDoc = [];
          pendingLong = null;
        }
      }
    }
    structFlags[structName] = flags;
  }

  // Extract subcommands from enums ending in Subcommand
  const subcommands = {};
  const subRe = /pub enum ([A-Za-z0-9_]+Subcommand)\s*\{([\s\S]*?)\n\}/g;
  let subm;
  while ((subm = subRe.exec(src)) !== null) {
    const enumName = subm[1];
    const vars = [];
    for (const line of subm[2].split("\n")) {
      const vm = line.trim().match(/^([A-Za-z0-9_]+)\s*(?:\{|,|\()/);
      if (vm && !line.trim().startsWith("///") && !line.trim().startsWith("#[")) {
        vars.push(
          vm[1].replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(),
        );
      }
    }
    subcommands[enumName] = vars;
  }

  // List command implementation files
  const cmdDir = path.join(REPO_ROOT, "crates/cli/src/commands");
  const commandFiles = fs.existsSync(cmdDir)
    ? fs
        .readdirSync(cmdDir)
        .filter((f) => f.endsWith(".rs"))
        .sort()
        .map((f) => `crates/cli/src/commands/${f}`)
    : [];

  return {
    binary_names: ["monoharness", "mono"],
    command_files: commandFiles,
    commands: topCommands.map((c) => ({
      ...c,
      flags: c.args_struct ? structFlags[c.args_struct] || [] : [],
    })),
    subcommands,
  };
}

function parseArchitecture(cargoMeta) {
  const archPath = path.join(REPO_ROOT, "ARCHITECTURE.md");
  const archText = fs.readFileSync(archPath, "utf-8");

  // Extract all **Architecture invariant:** blocks
  const invariants = [];
  const paragraphs = archText.split(/\n\s*\n/);
  let currentSection = "Overview";
  let idx = 0;

  for (const para of paragraphs) {
    const headingMatch = para.match(/^#{2,3}\s+(.+)$/m);
    if (headingMatch) {
      currentSection = headingMatch[1].trim();
    }
    const clean = para.replace(/\n/g, " ").trim();
    if (clean.startsWith("**Architecture invariant:**")) {
      idx += 1;
      invariants.push({
        id: `INV-${String(idx).padStart(2, "0")}`,
        section: currentSection,
        statement: clean.replace(/^\*\*Architecture invariant:\*\*\s*/, ""),
      });
    }
  }

  const workspaceIds = new Set(cargoMeta.workspace_members);
  const pkgById = new Map(cargoMeta.packages.map((p) => [p.id, p]));
  const crateDag = [];

  for (const id of cargoMeta.workspace_members) {
    const pkg = pkgById.get(id);
    if (!pkg) continue;
    const internalDeps = pkg.dependencies
      .filter((d) => d.path && d.kind !== "dev")
      .map((d) => d.name);
    const devDeps = pkg.dependencies
      .filter((d) => d.path && d.kind === "dev")
      .map((d) => d.name);
    crateDag.push({
      name: pkg.name,
      version: pkg.version,
      edition: pkg.edition,
      manifest_path: path.relative(REPO_ROOT, pkg.manifest_path),
      internal_dependencies: internalDeps,
      internal_dev_dependencies: devDeps,
      targets: pkg.targets.map((t) => ({
        name: t.name,
        kind: t.kind,
        src_path: path.relative(REPO_ROOT, t.src_path),
      })),
    });
  }

  return {
    stack_model: "Hourglass Stack",
    c4_layers: [
      {
        id: "plugins",
        name: "Plugins (Bodies & Capabilities)",
        layer: "edge",
        role: "Translate platform/device specifics into the six protocol facts; never decide.",
        boundary: "Waist-2",
      },
      {
        id: "gateway",
        name: "Gateway",
        layer: "runtime",
        role: "Runs plugins, routes actions, maps people across bodies, holds configuration and provider adapters.",
        boundary: "Waist-1 & Waist-2",
      },
      {
        id: "valve",
        name: "Valve",
        layer: "policy",
        role: "Deterministic policy enforcement inside Gateway doors (Cedar/RBAC, privacy, HITL, budget, quiet hours).",
        boundary: "Gateway Doors (Inbound, Context, Action)",
      },
      {
        id: "core",
        name: "Core",
        layer: "mind",
        role: "Deterministic event-sourced mind: opaque IDs, memory, expectations, salience, single gate loop.",
        boundary: "Waist-1",
      },
      {
        id: "lab",
        name: "Lab & Conformance",
        layer: "evaluation",
        role: "Beside-the-stack ablation, dataset converters, and black-box Waist-1/Waist-2 TCK.",
        boundary: "External Observer",
      },
    ],
    waists: [
      {
        id: "waist-1",
        name: "Waist 1 (Core <-> Gateway)",
        description:
          "Events in, actions out, context through one door. Core knows only opaque IDs, numbers, and descriptions.",
        protocol_facts: [
          "actor",
          "place",
          "audience",
          "event",
          "capability",
          "receipt",
        ],
      },
      {
        id: "waist-2",
        name: "Waist 2 (Gateway <-> Plugins)",
        description:
          "JSON-RPC / stdio / Unix socket boundary for built-in and out-of-process polyglot plugins.",
        receipt_outcomes: ["done", "refused", "held", "failed", "unknown"],
      },
    ],
    invariants_count: invariants.length,
    invariants,
    crate_dag: crateDag,
    workspace_member_count: workspaceIds.size,
  };
}

function classifyFile(relPath, specToDomain) {
  let category = "other";
  let crateOrDomain = "repo";
  let group = "research-and-repo";
  let docUrl = "/docs/dev/01-architecture";

  if (relPath.startsWith("crates/")) {
    const parts = relPath.split("/");
    const crateName = parts[1];
    crateOrDomain = `monoharness-${crateName}`;

    if (["protocol", "core", "store", "valve", "reason"].includes(crateName)) {
      group = "core-runtime";
      docUrl = `/docs/dev/04-crates/${crateName}`;
    } else if (["gateway", "tui", "cli"].includes(crateName)) {
      group = "gateway-and-interfaces";
      docUrl =
        crateName === "cli"
          ? "/docs/user/08-cli-reference"
          : `/docs/dev/04-crates/${crateName}`;
    } else {
      group = "lab-and-conformance";
      docUrl = `/docs/dev/04-crates/${crateName}`;
    }

    if (relPath.includes("/tests/") || relPath.endsWith("_test.rs")) {
      category = "rust-test";
    } else if (relPath.endsWith(".rs")) {
      category = "rust-source";
    } else if (relPath.endsWith("Cargo.toml")) {
      category = "manifest";
    } else if (relPath.endsWith(".toml") || relPath.endsWith(".json")) {
      category = "config-data";
    } else {
      category = "crate-asset";
    }
  } else if (relPath.startsWith("openspec/")) {
    group = "openspec-and-docs";
    docUrl = "/docs/dev/07-openspec";
    const parts = relPath.split("/");
    if (parts[1] === "specs" && parts[2]) {
      const domain = specToDomain.get(parts[2]);
      crateOrDomain = domain ? `openspec:${domain}` : "openspec:specs";
      category = "openspec-spec";
    } else if (parts[1] === "changes") {
      crateOrDomain = `openspec:change/${parts[2] || "root"}`;
      category = "openspec-change";
    } else {
      crateOrDomain = "openspec";
      category = "openspec-config";
    }
  } else if (relPath.startsWith("docs/")) {
    group = "openspec-and-docs";
    crateOrDomain = "docs";
    category = "design-doc";
    docUrl = "/docs/dev/01-architecture";
  } else if (relPath.startsWith("prior/")) {
    group = "openspec-and-docs";
    crateOrDomain = "prior";
    category = "prior-config";
    docUrl = "/docs/dev/03-memory-architecture";
  } else if (
    relPath.startsWith("lab/") ||
    relPath.startsWith("fuzz/") ||
    relPath.startsWith("examples/")
  ) {
    group = "lab-and-conformance";
    crateOrDomain = relPath.split("/")[0];
    category = relPath.startsWith("fuzz/")
      ? "fuzz-target"
      : relPath.startsWith("examples/")
        ? "example"
        : "lab-fixture";
    docUrl = relPath.startsWith("examples/")
      ? "/docs/dev/05-plugins-and-waist2/cleanroom-body-and-sdks"
      : "/docs/dev/08-research-and-benchmarks/lab-datasets-and-benchmarks";
  } else if (relPath.startsWith("research/")) {
    group = "research-and-repo";
    crateOrDomain = "research";
    category = "research-note";
    docUrl = "/docs/dev/08-research-and-benchmarks/research-archive";
  } else if (relPath.startsWith("scripts/")) {
    group = "research-and-repo";
    crateOrDomain = "scripts";
    category = "script";
    docUrl = "/docs/dev/09-contributing";
  } else if (relPath.startsWith("assets/")) {
    group = "research-and-repo";
    crateOrDomain = "brand-assets";
    category = "brand-asset";
    docUrl = "/docs/dev/01-architecture";
  } else if (
    relPath.startsWith(".github/") ||
    relPath.startsWith(".agents/") ||
    relPath.startsWith(".claude/")
  ) {
    group = "research-and-repo";
    crateOrDomain = relPath.split("/")[0];
    category = "repo-automation";
    docUrl = "/docs/dev/09-contributing";
  } else {
    group = "research-and-repo";
    crateOrDomain = "repo-root";
    category = relPath.endsWith(".md") ? "root-doc" : "root-config";
    docUrl = "/docs/dev/01-architecture";
  }

  return { group, crateOrDomain, category, docUrl };
}

function scanDocInventory() {
  const docsBase = path.join(DOCS_ROOT, "content/docs");
  const inventory = [];

  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith(".mdx") || entry.name.endsWith(".md")) {
        const rel = path.relative(docsBase, full).replaceAll(path.sep, "/");
        const isId = rel.endsWith(".id.mdx") || rel.endsWith(".id.md");
        const locale = isId ? "id" : "en";
        const raw = fs.readFileSync(full, "utf-8");
        const fmMatch = raw.match(/^---\n([\s\S]*?)\n---/);
        const meta = {};
        if (fmMatch) {
          for (const line of fmMatch[1].split("\n")) {
            const kv = line.match(/^([a-z_]+):\s*(.+)$/);
            if (kv) {
              meta[kv[1]] = kv[2].replace(/^["']|["']$/g, "").trim();
            }
          }
        }
        const slugPart = rel
          .replace(/(\.id)?\.(mdx|md)$/, "")
          .replace(/(^|\/)index$/, "");
        const url =
          (locale === "id" ? "/id" : "") +
          "/docs" +
          (slugPart ? `/${slugPart}` : "");

        inventory.push({
          file: `content/docs/${rel}`,
          url,
          locale,
          title: meta.title || slugPart || "index",
          version: meta.version || "0.1.0",
          verified_commit: meta.verified_commit || "",
          last_verified: meta.last_verified || "",
          status: meta.status || "stable",
          content_hash: meta.content_hash || sha256(raw),
        });
      }
    }
  }

  walk(docsBase);
  return inventory.sort((a, b) => a.file.localeCompare(b.file));
}

function buildFilesTreeJsx(entries, maxFilesPerFolder = 40) {
  const root = { folders: new Map(), files: [] };

  for (const item of entries) {
    const parts = item.path.split("/");
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      if (!cur.folders.has(seg)) {
        cur.folders.set(seg, { folders: new Map(), files: [] });
      }
      cur = cur.folders.get(seg);
    }
    cur.files.push(parts[parts.length - 1]);
  }

  function renderNode(node, indent) {
    const lines = [];
    const pad = "  ".repeat(indent);
    const folderNames = [...node.folders.keys()].sort((a, b) =>
      a.localeCompare(b),
    );
    for (const fname of folderNames) {
      const child = node.folders.get(fname);
      lines.push(`${pad}<Folder name="${escapeAttr(fname)}">`);
      lines.push(...renderNode(child, indent + 1));
      lines.push(`${pad}</Folder>`);
    }
    const sortedFiles = [...node.files].sort((a, b) => a.localeCompare(b));
    const shown = sortedFiles.slice(0, maxFilesPerFolder);
    for (const f of shown) {
      lines.push(`${pad}<File name="${escapeAttr(f)}" />`);
    }
    if (sortedFiles.length > maxFilesPerFolder) {
      lines.push(
        `${pad}<File name="... (+${sortedFiles.length - maxFilesPerFolder} more in table below)" />`,
      );
    }
    return lines;
  }

  return ["<Files>", ...renderNode(root, 1), "</Files>"].join("\n");
}

function buildMarkdownWithFrontmatter(fm, body) {
  const bodyHash = sha256(body);
  const sourceYaml =
    fm.source_files.length > 0
      ? fm.source_files.map((s) => `  - "${s}"`).join("\n")
      : '  - "ARCHITECTURE.md"';
  return `---
title: "${fm.title.replaceAll('"', '\\"')}"
description: "${fm.description.replaceAll('"', '\\"')}"
version: "${fm.version}"
verified_commit: "${fm.verified_commit}"
last_verified: "${fm.last_verified}"
status: "${fm.status}"
source_files:
${sourceYaml}
content_hash: "${bodyHash}"
---

${body}
`;
}

function renderAtlasGroupPage({
  title,
  description,
  intro,
  entries,
  version,
  commit,
  date,
  isId,
}) {
  const tree = buildFilesTreeJsx(entries, 60);
  const headerCols = isId
    ? "| Path | Crate / Domain | Kategori | Simbol Publik | Dokumen |"
    : "| Path | Crate / Domain | Category | Public Symbols | Doc Link |";
  const rows = entries.map((e) => {
    const syms =
      e.symbols.length > 0
        ? e.symbols.slice(0, 6).map((s) => `\`${escapeMdxText(s)}\``).join(", ") +
          (e.symbols.length > 6 ? ` (+${e.symbols.length - 6})` : "")
        : "—";
    const targetUrl = isId ? `/id${e.doc_url}` : e.doc_url;
    const docLink = `[${escapeMdxText(targetUrl)}](${targetUrl})`;
    return `| \`${escapeMdxText(e.path)}\` | \`${escapeMdxText(e.crate_or_domain)}\` | ${escapeMdxText(e.category)} | ${syms} | ${docLink} |`;
  });

  const body = `${intro}

<Callout type="info">
${isId ? `Total berkas terindeks pada grup ini: **${entries.length}** (commit \`${commit.slice(0, 7)}\`).` : `Total eligible tracked files in this group: **${entries.length}** (commit \`${commit.slice(0, 7)}\`).`}
</Callout>

## ${isId ? "Pohon Berkas" : "Directory Tree"}

${tree}

## ${isId ? "Tabel Berkas Lengkap" : "Complete File Table"}

${headerCols}
| --- | --- | --- | --- | --- |
${rows.join("\n")}
`;

  return buildMarkdownWithFrontmatter(
    {
      title,
      description,
      version,
      verified_commit: commit,
      last_verified: date,
      status: "generated",
      source_files: ["Cargo.toml", "ARCHITECTURE.md", "openspec/specs/INDEX.md"],
    },
    body,
  );
}

function main() {
  if (!fs.existsSync(REPO_ROOT)) {
    throw new Error(`MonoHarness repository not found at ${REPO_ROOT}`);
  }

  const commit = getGitHead();
  const commitDate = getGitHeadDate() || "2026-12-13";
  const tracked = getGitTrackedFiles();
  const cargoMeta = getCargoMetadata();
  const version = cargoMeta.packages[0]?.version || "0.1.0";
  const { domains: openspecDomains, specToDomain } = parseOpenSpecIndex();
  const cliCommands = parseCliCommands();
  const architecture = parseArchitecture(cargoMeta);

  const deniedFiles = [];
  const eligibleFiles = [];

  for (const relPath of tracked) {
    if (isDenied(relPath)) {
      deniedFiles.push(relPath);
      continue;
    }
    if (!isAllowed(relPath)) {
      continue;
    }
    const absPath = path.join(REPO_ROOT, relPath);
    if (!fs.existsSync(absPath) || fs.statSync(absPath).isDirectory()) {
      continue;
    }
    const stat = fs.statSync(absPath);
    const { group, crateOrDomain, category, docUrl } = classifyFile(
      relPath,
      specToDomain,
    );
    const symbols = relPath.endsWith(".rs") ? extractRustPubSymbols(absPath) : [];

    eligibleFiles.push({
      path: relPath,
      group,
      crate_or_domain: crateOrDomain,
      category,
      ext: path.extname(relPath).replace(/^\./, "") || "none",
      size_bytes: stat.size,
      symbols,
      doc_url: docUrl,
    });
  }

  // Write public/architecture.json
  const publicDir = path.join(DOCS_ROOT, "public");
  fs.mkdirSync(publicDir, { recursive: true });

  // Copy strictly allowlisted installer scripts into public/
  for (const installer of ["scripts/install.sh", "scripts/install.ps1"]) {
    if (!isAllowed(installer)) {
      throw new Error(`Installer path not allowlisted: ${installer}`);
    }
    const srcInstaller = path.join(REPO_ROOT, installer);
    if (!fs.existsSync(srcInstaller)) {
      throw new Error(`Missing MonoHarness installer: ${srcInstaller}`);
    }
    fs.copyFileSync(srcInstaller, path.join(publicDir, path.basename(installer)));
  }

  fs.writeFileSync(
    path.join(publicDir, "architecture.json"),
    JSON.stringify(
      {
        version,
        build_commit: commit,
        generated_at: new Date().toISOString(),
        ...architecture,
      },
      null,
      2,
    ) + "\n",
  );

  // Write public/file-map.json
  fs.writeFileSync(
    path.join(publicDir, "file-map.json"),
    JSON.stringify(
      {
        version,
        build_commit: commit,
        generated_at: new Date().toISOString(),
        eligible_file_count: eligibleFiles.length,
        files: eligibleFiles,
      },
      null,
      2,
    ) + "\n",
  );

  // Generate File Atlas MDX pages
  const atlasDir = path.join(DOCS_ROOT, "content/docs/dev/file-atlas");
  fs.mkdirSync(atlasDir, { recursive: true });

  const groupMeta = [
    {
      slug: "core-runtime",
      titleEn: "Core Runtime Crates",
      titleId: "Crate Runtime Inti",
      descEn:
        "File atlas for protocol, core, store, valve, and reason crates.",
      descId:
        "Atlas berkas untuk crate protocol, core, store, valve, dan reason.",
      introEn:
        "Covers the foundational Mind & Policy layers: `crates/protocol`, `crates/core`, `crates/store`, `crates/valve`, and `crates/reason`.",
      introId:
        "Mencakup lapisan Mind & Policy dasar: `crates/protocol`, `crates/core`, `crates/store`, `crates/valve`, dan `crates/reason`.",
    },
    {
      slug: "gateway-and-interfaces",
      titleEn: "Gateway, TUI & CLI",
      titleId: "Gateway, TUI & CLI",
      descEn: "File atlas for gateway, tui, and cli crates.",
      descId: "Atlas berkas untuk crate gateway, tui, dan cli.",
      introEn:
        "Covers the runtime host and operator interfaces: `crates/gateway`, `crates/tui`, and `crates/cli`.",
      introId:
        "Mencakup host runtime dan antarmuka operator: `crates/gateway`, `crates/tui`, dan `crates/cli`.",
    },
    {
      slug: "lab-and-conformance",
      titleEn: "Lab, Conformance, Fuzz & Examples",
      titleId: "Lab, Konformansi, Fuzz & Contoh",
      descEn:
        "File atlas for lab, conformance, non-sealed lab scenarios, fuzz targets, and cleanroom examples.",
      descId:
        "Atlas berkas untuk lab, conformance, skenario lab non-sealed, target fuzz, dan contoh cleanroom.",
      introEn:
        "Covers evaluation harnesses, black-box Waist-1/Waist-2 TCK, non-sealed lab adapters/profiles/scenarios, fuzzing targets, and `examples/cleanroom-body`. (`lab/scenarios/sealed/` is strictly excluded by policy.)",
      introId:
        "Mencakup harness evaluasi, TCK black-box Waist-1/Waist-2, adapter/profil/skenario lab non-sealed, target fuzzing, dan `examples/cleanroom-body`. (`lab/scenarios/sealed/` dikecualikan secara ketat oleh kebijakan.)",
    },
    {
      slug: "openspec-and-docs",
      titleEn: "OpenSpec & Design Docs",
      titleId: "OpenSpec & Dokumen Desain",
      descEn:
        "File atlas for openspec/specs, openspec/changes, docs/, and prior/.",
      descId:
        "Atlas berkas untuk openspec/specs, openspec/changes, docs/, dan prior/.",
      introEn:
        `Covers all ${specToDomain.size} OpenSpec specifications, archived changes, repository design docs under \`docs/\`, and \`prior/dispositions.json\`.`,
      introId:
        `Mencakup seluruh ${specToDomain.size} spesifikasi OpenSpec, riwayat arsip perubahan, dokumen desain di \`docs/\`, dan \`prior/dispositions.json\`.`,
    },
    {
      slug: "research-and-repo",
      titleEn: "Research, Scripts & Repo Root",
      titleId: "Riset, Skrip & Akar Repositori",
      descEn:
        "File atlas for research findings, scripts, brand assets, CI workflows, and root configuration files.",
      descId:
        "Atlas berkas untuk temuan riset, skrip, aset merek, alur kerja CI, dan berkas konfigurasi akar.",
      introEn:
        "Covers `research/`, `scripts/`, `assets/`, `.github/`, `.agents/`, `.claude/`, and root repository manifests.",
      introId:
        "Mencakup `research/`, `scripts/`, `assets/`, `.github/`, `.agents/`, `.claude/`, dan manifes akar repositori.",
    },
  ];

  const byGroup = new Map();
  for (const g of groupMeta) byGroup.set(g.slug, []);
  for (const f of eligibleFiles) {
    if (!byGroup.has(f.group)) byGroup.set(f.group, []);
    byGroup.get(f.group).push(f);
  }

  for (const g of groupMeta) {
    const entries = byGroup.get(g.slug) || [];
    fs.writeFileSync(
      path.join(atlasDir, `${g.slug}.mdx`),
      renderAtlasGroupPage({
        title: g.titleEn,
        description: g.descEn,
        intro: g.introEn,
        entries,
        version,
        commit,
        date: commitDate,
        isId: false,
      }),
    );
    fs.writeFileSync(
      path.join(atlasDir, `${g.slug}.id.mdx`),
      renderAtlasGroupPage({
        title: g.titleId,
        description: g.descId,
        intro: g.introId,
        entries,
        version,
        commit,
        date: commitDate,
        isId: true,
      }),
    );
  }

  // File Atlas Index (EN & ID)
  const summaryRowsEn = groupMeta
    .map((g) => {
      const count = (byGroup.get(g.slug) || []).length;
      return `| [${g.titleEn}](/docs/dev/file-atlas/${g.slug}) | ${count} | ${g.descEn} |`;
    })
    .join("\n");

  const summaryRowsId = groupMeta
    .map((g) => {
      const count = (byGroup.get(g.slug) || []).length;
      return `| [${g.titleId}](/id/docs/dev/file-atlas/${g.slug}) | ${count} | ${g.descId} |`;
    })
    .join("\n");

  const indexBodyEn = `Auto-generated index covering **100% (${eligibleFiles.length} / ${eligibleFiles.length})** of eligible tracked files in MonoHarness at commit \`${commit}\`.

<Callout type="warn">
Allowlist-first policy active. Sealed evaluation suites (\`lab/scenarios/sealed/\`), \`key.txt\`, \`.env*\`, \`*.key\`, and \`*.pem\` are excluded and never ingested.
</Callout>

## Atlas Sections

| Section | Tracked Files | Coverage |
| --- | ---: | --- |
${summaryRowsEn}

## Machine Artifacts

- [\`/manifest.json\`](/manifest.json) — build commit, eligible count (${eligibleFiles.length}), CLI commands (${cliCommands.commands.length}), and doc inventory
- [\`/architecture.json\`](/architecture.json) — C4 layers, Waist-1/Waist-2, ${architecture.invariants_count} invariants, and ${architecture.crate_dag.length}-crate Cargo DAG
- [\`/file-map.json\`](/file-map.json) — full per-file symbol & documentation map
`;

  const indexBodyId = `Indeks otomatis yang mencakup **100% (${eligibleFiles.length} / ${eligibleFiles.length})** berkas terlacak yang memenuhi syarat di MonoHarness pada commit \`${commit}\`.

<Callout type="warn">
Kebijakan allowlist-first aktif. Suite evaluasi tersegel (\`lab/scenarios/sealed/\`), \`key.txt\`, \`.env*\`, \`*.key\`, dan \`*.pem\` dikecualikan dan tidak pernah dibaca.
</Callout>

## Bagian Atlas

| Bagian | Jumlah Berkas | Cakupan |
| --- | ---: | --- |
${summaryRowsId}

## Artifak Mesin

- [\`/manifest.json\`](/manifest.json) — commit build, jumlah berkas (${eligibleFiles.length}), perintah CLI (${cliCommands.commands.length}), dan inventaris dokumen
- [\`/architecture.json\`](/architecture.json) — lapisan C4, Waist-1/Waist-2, ${architecture.invariants_count} invarian, dan DAG Cargo ${architecture.crate_dag.length} crate
- [\`/file-map.json\`](/file-map.json) — peta simbol & dokumentasi per berkas lengkap
`;

  fs.writeFileSync(
    path.join(atlasDir, "index.mdx"),
    buildMarkdownWithFrontmatter(
      {
        title: "File Atlas",
        description:
          "100% auto-synced repository file map, Rust public symbol index, and allowlist coverage.",
        version,
        verified_commit: commit,
        last_verified: commitDate,
        status: "generated",
        source_files: ["Cargo.toml", "ARCHITECTURE.md"],
      },
      indexBodyEn,
    ),
  );

  fs.writeFileSync(
    path.join(atlasDir, "index.id.mdx"),
    buildMarkdownWithFrontmatter(
      {
        title: "Atlas Berkas",
        description:
          "Peta berkas repositori otomatis 100%, indeks simbol publik Rust, dan cakupan allowlist.",
        version,
        verified_commit: commit,
        last_verified: commitDate,
        status: "generated",
        source_files: ["Cargo.toml", "ARCHITECTURE.md"],
      },
      indexBodyId,
    ),
  );

  fs.writeFileSync(
    path.join(atlasDir, "meta.json"),
    JSON.stringify(
      {
        title: "File Atlas",
        pages: ["index", ...groupMeta.map((g) => g.slug)],
      },
      null,
      2,
    ) + "\n",
  );

  fs.writeFileSync(
    path.join(atlasDir, "meta.id.json"),
    JSON.stringify(
      {
        title: "Atlas Berkas",
        pages: ["index", ...groupMeta.map((g) => g.slug)],
      },
      null,
      2,
    ) + "\n",
  );

  // Scan doc inventory AFTER generating file-atlas pages
  const docInventory = scanDocInventory();

  // Write public/manifest.json
  fs.writeFileSync(
    path.join(publicDir, "manifest.json"),
    JSON.stringify(
      {
        build_commit: commit,
        commit_date: commitDate,
        version,
        generated_at: new Date().toISOString(),
        eligible_file_count: eligibleFiles.length,
        denied_excluded_count: deniedFiles.length,
        excluded_patterns: [
          "lab/scenarios/sealed/**",
          "key.txt",
          ".env*",
          "*.key",
          "*.pem",
        ],
        crates_count: architecture.crate_dag.length,
        openspec_domain_count: openspecDomains.length,
        openspec_spec_count: specToDomain.size,
        openspec_domains: openspecDomains,
        cli_commands: cliCommands,
        doc_inventory: docInventory,
      },
      null,
      2,
    ) + "\n",
  );

  console.log(
    JSON.stringify(
      {
        status: "ok",
        build_commit: commit,
        version,
        eligible_file_count: eligibleFiles.length,
        denied_excluded_count: deniedFiles.length,
        crates_count: architecture.crate_dag.length,
        openspec_spec_count: specToDomain.size,
        cli_command_count: cliCommands.commands.length,
        doc_inventory_count: docInventory.length,
      },
      null,
      2,
    ),
  );
}

main();
