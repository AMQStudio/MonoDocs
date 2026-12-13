import { defineDocs } from "fumadocs-mdx/macro";
import { loader } from "fumadocs-core/source";
import { metaSchema, pageSchema } from "fumadocs-core/source/schema";
import { z } from "zod";
import { i18n } from "@/lib/i18n";

export const docsSchema = pageSchema.extend({
  version: z.string().default("0.1.0"),
  verified_commit: z
    .string()
    .default("da6053316992842e0e59d946158def0fc5a1dac6"),
  last_verified: z.string().default("2026-12-13"),
  status: z
    .enum(["stable", "draft", "deprecated", "experimental", "generated"])
    .default("stable"),
  source_files: z.array(z.string()).default([]),
  content_hash: z.string().default(""),
});

export const docs = defineDocs({
  dir: "content/docs",
  docs: {
    schema: docsSchema,
    postprocess: {
      includeProcessedMarkdown: true,
    },
  },
  meta: {
    schema: metaSchema,
  },
});

export const source = loader({
  source: docs.toFumadocsSource(),
  baseUrl: "/docs",
  i18n,
});
