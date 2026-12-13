import { defineConfig } from "fumadocs-mdx/config";
import { remarkMdxMermaid } from "fumadocs-core/mdx-plugins";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";

export default defineConfig({
  mdxOptions: {
    remarkPlugins: [remarkMath, remarkMdxMermaid],
    rehypeCodeOptions: {
      fallbackLanguage: "plaintext",
    },
    rehypePlugins: (v) => [rehypeKatex, ...v],
  },
});
