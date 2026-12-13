import { type InferPageType, llms } from "fumadocs-core/source";
import { source } from "@/lib/source";

export async function getLLMText(page: InferPageType<typeof source>) {
  const processed = await page.data.getText("processed");
  const lines = [
    `# ${page.data.title}`,
    "",
    `> URL: ${page.url} | Version: ${page.data.version} | Verified Commit: ${page.data.verified_commit} | Last Verified: ${page.data.last_verified} | Status: ${page.data.status}`,
  ];
  if (page.data.description) {
    lines.push("", page.data.description);
  }
  lines.push("", processed);
  return lines.join("\n");
}

export const llmsRenderer = llms(source, {
  renderPage: getLLMText,
});
