/** Which sha256 names the exact source-text implementation - cleaning, fencing and measuring hidden text - a process runs? */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// Every file whose text decides what the cleaner, the fence, the turn-marker check, the address check or the measure of hidden text does.
const IMPLEMENTATION_FILES = [
  "declare-sanitizer-version.ts",
  "declare-address-pattern.ts",
  "declare-encoded-blob.ts",
  "declare-invisible-characters.ts",
  "declare-untrusted-fence.ts",
  "declare-chat-control-pattern.ts",
  "remove-chat-control.ts",
  "replace-contacts.ts",
  "strip-html-comments.ts",
  "sanitize-text.ts",
  "measure-concealed-text.ts",
  "find-visible-text.ts",
  "keep-invisible-characters.ts",
  "explain-surviving-turn-marker.ts",
  "fence-untrusted-text.ts",
  "find-leaked-address.ts",
] as const;

// The library that finds phone numbers decides what the cleaner removes, so its version counts too.
function phoneLibraryVersion(): string {
  return (createRequire(import.meta.url)("libphonenumber-js/package.json") as { version: string }).version;
}

export function deriveSanitizerSha256(): string {
  const digest = createHash("sha256").update(`libphonenumber-js@${phoneLibraryVersion()}\0`);
  for (const name of IMPLEMENTATION_FILES) {
    digest.update(name).update("\0")
      .update(readFileSync(new URL(name, import.meta.url), "utf8").replace(/\r\n/g, "\n")).update("\0");
  }
  return digest.digest("hex");
}
