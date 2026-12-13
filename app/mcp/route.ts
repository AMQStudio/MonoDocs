import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readSanitizedArtifact } from "@/lib/artifacts";
import { getLLMText } from "@/lib/llms";
import { searchServer } from "@/lib/search";
import { source } from "@/lib/source";

const MAX_RESPONSE_BYTES = 64 * 1024; // 64 KiB cap
const RATE_LIMIT_MAX = 60;
const RATE_LIMIT_WINDOW_MS = 60_000;

// In-memory sliding window per client IP (safe for single-container deployment)
const rateBuckets = new Map<string, number[]>();

function checkRateLimit(clientKey: string): {
  allowed: boolean;
  retryAfterSec: number;
  remaining: number;
} {
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;
  const timestamps = (rateBuckets.get(clientKey) ?? []).filter(
    (t) => t > windowStart,
  );

  if (timestamps.length >= RATE_LIMIT_MAX) {
    const oldest = timestamps[0];
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000),
    );
    rateBuckets.set(clientKey, timestamps);
    return { allowed: false, retryAfterSec, remaining: 0 };
  }

  timestamps.push(now);
  rateBuckets.set(clientKey, timestamps);

  // Prune stale buckets if map grows large
  if (rateBuckets.size > 2000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.length === 0 || v[v.length - 1] <= windowStart) {
        rateBuckets.delete(k);
      }
    }
  }

  return {
    allowed: true,
    retryAfterSec: 0,
    remaining: RATE_LIMIT_MAX - timestamps.length,
  };
}

function getClientKey(req: NextRequest): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    return xff.split(",")[0].trim() || "unknown";
  }
  return req.headers.get("x-real-ip")?.trim() || "local";
}

function jsonRpcResponse(
  id: string | number | null,
  result: unknown,
  extraHeaders?: Record<string, string>,
) {
  let payload = JSON.stringify({ jsonrpc: "2.0", id, result });
  if (Buffer.byteLength(payload, "utf-8") > MAX_RESPONSE_BYTES) {
    const r = result as { content?: Array<{ type: string; text: string }> };
    const rawText = r?.content?.[0]?.text ?? JSON.stringify(result);
    const suffix = "\n\n[truncated to 64 KiB response cap]";
    let low = 0;
    let high = rawText.length;
    let best = JSON.stringify({
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: suffix }] },
    });

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const candidateText = `${rawText.slice(0, mid)}${suffix}`;
      const candidatePayload = JSON.stringify({
        jsonrpc: "2.0",
        id,
        result: r?.content
          ? { ...r, content: [{ type: "text", text: candidateText }] }
          : { content: [{ type: "text", text: candidateText }], truncated: true },
      });
      if (Buffer.byteLength(candidatePayload, "utf-8") <= MAX_RESPONSE_BYTES) {
        best = candidatePayload;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    payload = best;
  }

  return new NextResponse(payload, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

function jsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
  status = 200,
  extraHeaders?: Record<string, string>,
) {
  return NextResponse.json(
    { jsonrpc: "2.0", id, error: { code, message } },
    { status, headers: extraHeaders },
  );
}

const SearchDocsArgs = z.object({
  query: z.string().min(1).max(300),
  lang: z.enum(["en", "id"]).default("en"),
  limit: z.number().int().min(1).max(20).default(10),
});

const GetDocPageArgs = z.object({
  path: z.string().min(1).max(300),
  lang: z.enum(["en", "id"]).default("en"),
});

const GetArchArgs = z.object({
  section: z
    .enum(["all", "c4_layers", "waists", "invariants", "crate_dag"])
    .default("all"),
});

const LookupFileMapArgs = z.object({
  query: z.string().max(200).optional(),
  crate_or_domain: z.string().max(120).optional(),
  group: z.string().max(120).optional(),
  limit: z.number().int().min(1).max(100).default(30),
});

const GetManifestArgs = z.object({
  include_inventory: z.boolean().default(false),
  include_cli: z.boolean().default(false),
});

const TOOL_DEFINITIONS = [
  {
    name: "search_docs",
    description:
      "Search MonoDocs user, developer, architecture, and file-atlas documentation.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query string" },
        lang: {
          type: "string",
          enum: ["en", "id"],
          default: "en",
          description: "Documentation language",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 20,
          default: 10,
        },
      },
      required: ["query"],
    },
  },
  {
    name: "get_doc_page",
    description:
      "Fetch the clean Markdown content and metadata of a documentation page by path or slug (e.g. '/docs/dev/01-architecture/invariants' or 'user/08-cli-reference').",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Page URL or slug path" },
        lang: { type: "string", enum: ["en", "id"], default: "en" },
      },
      required: ["path"],
    },
  },
  {
    name: "get_architecture_graph",
    description:
      "Return MonoHarness C4 layers, Waist-1/Waist-2 contracts, 15 Architecture Invariants, and Cargo crate dependency DAG from sanitized build artifacts.",
    inputSchema: {
      type: "object",
      properties: {
        section: {
          type: "string",
          enum: ["all", "c4_layers", "waists", "invariants", "crate_dag"],
          default: "all",
        },
      },
    },
  },
  {
    name: "lookup_file_map",
    description:
      "Query sanitized file-map.json for MonoHarness tracked files, Rust public symbols, crate/domain classification, and documentation links.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Substring match on path or Rust symbol",
        },
        crate_or_domain: {
          type: "string",
          description: "Filter by crate or OpenSpec domain",
        },
        group: { type: "string", description: "Filter by atlas group" },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 30 },
      },
    },
  },
  {
    name: "get_manifest",
    description:
      "Return MonoDocs build manifest (build_commit, version, eligible_file_count, OpenSpec counts, optional CLI commands & doc inventory).",
    inputSchema: {
      type: "object",
      properties: {
        include_inventory: { type: "boolean", default: false },
        include_cli: { type: "boolean", default: false },
      },
    },
  },
];

function resolveSlugFromPath(inputPath: string): {
  slugs: string[];
  inferredLang?: "en" | "id";
} {
  const cleaned = inputPath
    .trim()
    .replace(/^https?:\/\/[^/]+/, "")
    .replace(/^\/+|\/+$/g, "")
    .replace(/\.(md|mdx)$/i, "");
  const parts = cleaned.split("/").filter(Boolean);
  let inferredLang: "en" | "id" | undefined;
  if (parts[0] === "id" || parts[0] === "en") {
    inferredLang = parts.shift() as "en" | "id";
  }
  if (parts[0] === "docs") {
    parts.shift();
  }
  return { slugs: parts, inferredLang };
}

export async function GET() {
  return NextResponse.json({
    name: "monodocs-mcp",
    version: "0.1.0",
    transport: "streamable-http",
    protocolVersion: "2025-03-26",
    rateLimit: { maxRequests: RATE_LIMIT_MAX, windowMs: RATE_LIMIT_WINDOW_MS },
    maxResponseBytes: MAX_RESPONSE_BYTES,
    tools: TOOL_DEFINITIONS.map((t) => t.name),
  });
}

export async function POST(request: NextRequest) {
  const rate = checkRateLimit(getClientKey(request));
  const rateHeaders = {
    "X-RateLimit-Limit": String(RATE_LIMIT_MAX),
    "X-RateLimit-Remaining": String(rate.remaining),
  };

  if (!rate.allowed) {
    return jsonRpcError(null, -32000, "Rate limit exceeded (60 req/min)", 429, {
      ...rateHeaders,
      "Retry-After": String(rate.retryAfterSec),
    });
  }

  let body: {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };

  try {
    body = await request.json();
  } catch {
    return jsonRpcError(null, -32700, "Parse error: invalid JSON", 400, rateHeaders);
  }

  const id = body.id ?? null;

  if (body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return jsonRpcError(
      id,
      -32600,
      "Invalid Request: expected JSON-RPC 2.0 with method",
      400,
      rateHeaders,
    );
  }

  switch (body.method) {
    case "initialize":
      return jsonRpcResponse(
        id,
        {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "monodocs-mcp", version: "0.1.0" },
        },
        rateHeaders,
      );

    case "notifications/initialized":
      return new NextResponse(null, { status: 202, headers: rateHeaders });

    case "ping":
      return jsonRpcResponse(id, {}, rateHeaders);

    case "tools/list":
      return jsonRpcResponse(id, { tools: TOOL_DEFINITIONS }, rateHeaders);

    case "tools/call": {
      const toolName = body.params?.name;
      const rawArgs = (body.params?.arguments ?? {}) as Record<string, unknown>;

      if (typeof toolName !== "string") {
        return jsonRpcError(
          id,
          -32602,
          "Invalid params: missing tool name",
          200,
          rateHeaders,
        );
      }

      if (toolName === "search_docs") {
        const parsed = SearchDocsArgs.safeParse(rawArgs);
        if (!parsed.success) {
          return jsonRpcError(
            id,
            -32602,
            `Invalid params: ${parsed.error.message}`,
            200,
            rateHeaders,
          );
        }
        const results = await searchServer.search(parsed.data.query, {
          locale: parsed.data.lang,
          limit: parsed.data.limit,
        });
        return jsonRpcResponse(
          id,
          {
            content: [
              {
                type: "text",
                text: JSON.stringify(results.slice(0, parsed.data.limit), null, 2),
              },
            ],
          },
          rateHeaders,
        );
      }

      if (toolName === "get_doc_page") {
        const parsed = GetDocPageArgs.safeParse(rawArgs);
        if (!parsed.success) {
          return jsonRpcError(
            id,
            -32602,
            `Invalid params: ${parsed.error.message}`,
            200,
            rateHeaders,
          );
        }
        const { slugs, inferredLang } = resolveSlugFromPath(parsed.data.path);
        const lang = inferredLang ?? parsed.data.lang;
        let page = source.getPage(slugs, lang);
        if (!page && slugs[slugs.length - 1] === "index") {
          page = source.getPage(slugs.slice(0, -1), lang);
        }
        if (!page) {
          return jsonRpcResponse(
            id,
            {
              isError: true,
              content: [
                {
                  type: "text",
                  text: `Page not found for path "${parsed.data.path}" (lang=${lang}).`,
                },
              ],
            },
            rateHeaders,
          );
        }
        const text = await getLLMText(page);
        return jsonRpcResponse(
          id,
          { content: [{ type: "text", text }] },
          rateHeaders,
        );
      }

      if (toolName === "get_architecture_graph") {
        const parsed = GetArchArgs.safeParse(rawArgs);
        if (!parsed.success) {
          return jsonRpcError(
            id,
            -32602,
            `Invalid params: ${parsed.error.message}`,
            200,
            rateHeaders,
          );
        }
        const arch = await readSanitizedArtifact<Record<string, unknown>>(
          "architecture.json",
        );
        const data =
          parsed.data.section === "all"
            ? arch
            : {
                version: arch.version,
                build_commit: arch.build_commit,
                [parsed.data.section]: arch[parsed.data.section],
              };
        return jsonRpcResponse(
          id,
          { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] },
          rateHeaders,
        );
      }

      if (toolName === "lookup_file_map") {
        const parsed = LookupFileMapArgs.safeParse(rawArgs);
        if (!parsed.success) {
          return jsonRpcError(
            id,
            -32602,
            `Invalid params: ${parsed.error.message}`,
            200,
            rateHeaders,
          );
        }
        const fileMap = await readSanitizedArtifact<{
          version: string;
          build_commit: string;
          eligible_file_count: number;
          files: Array<{
            path: string;
            group: string;
            crate_or_domain: string;
            category: string;
            symbols: string[];
            doc_url: string;
          }>;
        }>("file-map.json");

        const q = parsed.data.query?.toLowerCase();
        const filtered = fileMap.files.filter((f) => {
          if (
            parsed.data.crate_or_domain &&
            f.crate_or_domain !== parsed.data.crate_or_domain
          ) {
            return false;
          }
          if (parsed.data.group && f.group !== parsed.data.group) {
            return false;
          }
          if (q) {
            const hitPath = f.path.toLowerCase().includes(q);
            const hitSym = f.symbols.some((s) => s.toLowerCase().includes(q));
            if (!hitPath && !hitSym) return false;
          }
          return true;
        });

        const result = {
          version: fileMap.version,
          build_commit: fileMap.build_commit,
          total_matches: filtered.length,
          returned: Math.min(filtered.length, parsed.data.limit),
          files: filtered.slice(0, parsed.data.limit),
        };

        return jsonRpcResponse(
          id,
          { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] },
          rateHeaders,
        );
      }

      if (toolName === "get_manifest") {
        const parsed = GetManifestArgs.safeParse(rawArgs);
        if (!parsed.success) {
          return jsonRpcError(
            id,
            -32602,
            `Invalid params: ${parsed.error.message}`,
            200,
            rateHeaders,
          );
        }
        const manifest = await readSanitizedArtifact<Record<string, unknown>>(
          "manifest.json",
        );
        const out: Record<string, unknown> = { ...manifest };
        if (!parsed.data.include_inventory) {
          out.doc_inventory_count = Array.isArray(manifest.doc_inventory)
            ? manifest.doc_inventory.length
            : 0;
          delete out.doc_inventory;
        }
        if (!parsed.data.include_cli) {
          delete out.cli_commands;
        }
        return jsonRpcResponse(
          id,
          { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] },
          rateHeaders,
        );
      }

      return jsonRpcError(
        id,
        -32601,
        `Unknown tool: ${toolName}`,
        200,
        rateHeaders,
      );
    }

    default:
      return jsonRpcError(
        id,
        -32601,
        `Method not found: ${body.method}`,
        200,
        rateHeaders,
      );
  }
}
