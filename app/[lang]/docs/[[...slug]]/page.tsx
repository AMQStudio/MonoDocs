import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { createRelativeLink } from "fumadocs-ui/mdx";
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from "fumadocs-ui/layouts/docs/page";
import { getMDXComponents } from "@/mdx-components";
import { source } from "@/lib/source";

export default async function Page(props: {
  params: Promise<{ lang: string; slug?: string[] }>;
}) {
  const params = await props.params;
  const page = source.getPage(params.slug, params.lang);

  if (!page) {
    const prefix = params.lang === "id" ? "/id" : "";
    if (!params.slug || params.slug.length === 0 || (params.slug.length === 1 && params.slug[0] === "user")) {
      redirect(`${prefix}/docs/user/01-getting-started`);
    }
    if (params.slug.length === 1 && params.slug[0] === "dev") {
      redirect(`${prefix}/docs/dev/01-architecture`);
    }
    notFound();
  }

  const { body: MDXContent, toc } = await page.data.load();

  return (
    <DocsPage toc={toc} full={page.data.full}>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-fd-muted-foreground">
        <span className="rounded-md border border-fd-border px-2 py-0.5 font-mono">
          v{page.data.version}
        </span>
        <span className="rounded-md border border-fd-border px-2 py-0.5 font-mono">
          {page.data.status}
        </span>
        <span className="font-mono">
          commit {page.data.verified_commit.slice(0, 7)}
        </span>
        <span>verified {page.data.last_verified}</span>
      </div>
      <DocsBody>
        <MDXContent
          components={getMDXComponents({
            a: createRelativeLink(source, page),
          })}
        />
      </DocsBody>
    </DocsPage>
  );
}

export function generateStaticParams() {
  return source.generateParams("slug", "lang");
}

export async function generateMetadata(props: {
  params: Promise<{ lang: string; slug?: string[] }>;
}): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug, params.lang);
  if (!page) return {};

  return {
    title: page.data.title,
    description: page.data.description,
  };
}
