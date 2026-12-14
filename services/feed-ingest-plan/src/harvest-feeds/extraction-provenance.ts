/** Fingerprint the exact extraction and sanitization implementations used by this process. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { deriveSanitizerSha256 } from "@idhazh/common-contracts/source-text";
import { z } from "zod";

function fingerprint(paths: readonly string[]): string {
  const digest = createHash("sha256");
  for (const path of paths) {
    digest.update(path).update("\0")
      .update(readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n")).update("\0");
  }
  return digest.digest("hex");
}

const require = createRequire(import.meta.url);
function libraryVersion(name: "defuddle" | "linkedom" | "turndown"): string {
  // These pinned libraries export their entry point one directory below their manifest.
  return z.object({ version: z.string().min(1) }).parse(JSON.parse(
    readFileSync(resolve(dirname(require.resolve(name)), "..", "package.json"), "utf8"),
  )).version;
}

export const EXTRACTOR_VERSION = `defuddle-${libraryVersion("defuddle")}-linkedom-${libraryVersion("linkedom")}-turndown-${libraryVersion("turndown")}-bun-${Bun.version}-idhazh-${fingerprint([
  "dom-extractor.ts", "../count-article-words.ts", "corroborated-words.ts", "extraction-quality.ts", "extraction-controls.ts",
  "parse-document.ts", "extraction-provenance.ts", "semantic-extractor.ts", "sanitize-dom.ts", "content-evidence.ts",
  "concealed-text-evidence.ts", "decode-html-text.ts",
  "../api/prepare-article-input.ts",
])}`;
export const SANITIZER_FINGERPRINT = `idhazh-typescript-sanitizer-3-${deriveSanitizerSha256()}`;
