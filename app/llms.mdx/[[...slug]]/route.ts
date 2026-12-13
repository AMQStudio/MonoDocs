import { NextRequest, NextResponse } from "next/server";
import { getLLMText } from "@/lib/llms";
import { source } from "@/lib/source";

function resolveDocPage(rawSegments: string[] = []) {
  const segments = [...rawSegments];
  let lang: "en" | "id" = "en";

  if (segments[0] === "id" || segments[0] === "en") {
    lang = segments.shift() as "en" | "id";
  }
  if (segments[0] === "docs") {
    segments.shift();
  }
  if (segments.length > 0) {
    const last = segments[segments.length - 1];
    segments[segments.length - 1] = last.replace(/\.(md|mdx)$/i, "");
  }
  if (segments.length > 0 && segments[segments.length - 1] === "") {
    segments.pop();
  }

  let page = source.getPage(segments, lang);
  if (!page && segments[segments.length - 1] === "index") {
    page = source.getPage(segments.slice(0, -1), lang);
  }
  if (!page && segments.length === 1 && segments[0] === "user") {
    page = source.getPage(["user", "01-getting-started"], lang);
  }
  if (!page && segments.length === 1 && segments[0] === "dev") {
    page = source.getPage(["dev", "01-architecture"], lang);
  }
  return page;
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ slug?: string[] }> },
) {
  const { slug } = await context.params;
  const page = resolveDocPage(slug);

  if (!page) {
    return NextResponse.json(
      { error: "Documentation page not found" },
      { status: 404 },
    );
  }

  const markdown = await getLLMText(page);
  return new NextResponse(markdown, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      Vary: "Accept",
      "Cache-Control": "public, max-age=300",
    },
  });
}
