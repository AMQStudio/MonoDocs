import { NextRequest, NextResponse } from "next/server";
import { llmsRenderer } from "@/lib/llms";

export async function GET(request: NextRequest) {
  const langParam = request.nextUrl.searchParams.get("lang");
  const lang = langParam === "id" ? "id" : "en";
  const fullText = await llmsRenderer.full(lang);

  return new NextResponse(fullText, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}
