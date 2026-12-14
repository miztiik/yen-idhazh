/** Which sha256 names the exact source-text cleaner implementation a process runs? */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// Every file whose text decides what the cleaner, the fence, the turn-marker check or the address check does.
const IMPLEMENTATION_FILES = [
  "declare-sanitizer-version.ts",
  "declare-invisible-characters.ts",
  "declare-untrusted-fence.ts",
  "declare-chat-control-pattern.ts",
  "remove-chat-control.ts",
  "strip-html-comments.ts",
  "sanitize-text.ts",
  "explain-surviving-turn-marker.ts",
  "fence-untrusted-text.ts",
  "find-leaked-address.ts",
] as const;

export function deriveSanitizerSha256(): string {
  const digest = createHash("sha256");
  for (const name of IMPLEMENTATION_FILES) {
    digest.update(name).update("\0")
      .update(readFileSync(new URL(name, import.meta.url), "utf8").replace(/\r\n/g, "\n")).update("\0");
  }
  return digest.digest("hex");
}
