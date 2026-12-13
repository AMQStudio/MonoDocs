import fs from "node:fs/promises";
import path from "node:path";

const ALLOWED_ARTIFACTS = new Set([
  "manifest.json",
  "architecture.json",
  "file-map.json",
]);

const cache = new Map<string, unknown>();

export async function readSanitizedArtifact<T>(filename: string): Promise<T> {
  if (!ALLOWED_ARTIFACTS.has(filename)) {
    throw new Error(`Artifact not allowlisted: ${filename}`);
  }
  const cached = cache.get(filename);
  if (cached !== undefined) {
    return cached as T;
  }

  const filePath = path.join(process.cwd(), "public", filename);
  const raw = await fs.readFile(filePath, "utf-8");
  const parsed = JSON.parse(raw) as T;
  cache.set(filename, parsed);
  return parsed;
}
