import { NextRequest, NextResponse } from "next/server";
import { readSanitizedArtifact } from "@/lib/artifacts";
import { llmsRenderer } from "@/lib/llms";

interface ManifestSummary {
  version: string;
  build_commit: string;
  eligible_file_count: number;
  crates_count: number;
  openspec_spec_count: number;
}

export async function GET(request: NextRequest) {
  const langParam = request.nextUrl.searchParams.get("lang");
  const lang = langParam === "id" ? "id" : "en";

  const manifest = await readSanitizedArtifact<ManifestSummary>("manifest.json");
  const index = llmsRenderer.index(lang);

  const header = [
    "# MonoHarness Documentation (MonoDocs)",
    "",
    `> Version: ${manifest.version} | Build Commit: ${manifest.build_commit} | Eligible Tracked Files: ${manifest.eligible_file_count} | Crates: ${manifest.crates_count} | OpenSpec Specs: ${manifest.openspec_spec_count}`,
    "",
    "## AI-Native & Machine Endpoints",
    "- `/llms.txt`: Curated documentation index (add `?lang=id` for Bahasa Indonesia)",
    "- `/llms-full.txt`: Full concatenated Markdown corpus (non-default; add `?lang=id` for Bahasa Indonesia)",
    "- `/docs/<path>` with `Accept: text/markdown` (or `/llms.mdx/docs/<path>.md`): Single-page clean Markdown",
    "- `/api/search?query=<q>&locale=<en|id>`: Full-text Orama search endpoint",
    "- `/mcp`: Streamable HTTP JSON-RPC 2.0 MCP server (`search_docs`, `get_doc_page`, `get_architecture_graph`, `lookup_file_map`, `get_manifest`)",
    "- `/manifest.json`, `/architecture.json`, `/file-map.json`: Sanitized build artifacts",
    "",
  ].join("\n");

  return new NextResponse(`${header}${index}\n`, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}
