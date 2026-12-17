/** Are the committed search-model files present and byte-identical to the digests the config names? */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat } from "node:fs/promises";
import { join } from "node:path";

const messages = {
  ASSETS_MISSING: "The search model files are not in the checkout.",
  ASSETS_INVALID: "The search model files do not match the committed digests.",
} as const;

export class SearchAssetError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "SearchAssetError";
  }
}

const isMissing = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";

async function digestOf(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

// The committed digest map names every file the loader may read, so the list is fixed and small.
export async function verifySearchAssets(directory: string, digests: Readonly<Record<string, string>>) {
  try {
    if (!(await lstat(directory)).isDirectory()) throw new SearchAssetError("ASSETS_INVALID");
    for (const [file, expected] of Object.entries(digests)) {
      const path = join(directory, file);
      if (!(await lstat(path)).isFile() || await digestOf(path) !== expected) {
        throw new SearchAssetError("ASSETS_INVALID");
      }
    }
  } catch (error) {
    if (error instanceof SearchAssetError) throw error;
    throw new SearchAssetError(isMissing(error) ? "ASSETS_MISSING" : "ASSETS_INVALID");
  }
}
