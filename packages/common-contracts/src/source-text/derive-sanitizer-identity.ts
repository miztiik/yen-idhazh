/** Which one string names the exact source-text cleaner a process runs, for every language that records it? */
import { SANITIZER_VERSION } from "./declare-sanitizer-version";
import { deriveSanitizerSha256 } from "./derive-sanitizer-sha256";

// The version name, then the first 16 hex digits of the implementation digest: short enough for the 64-character
// column the reference dataset keeps, and different for every edit of a file the cleaner is built from. A reader
// compares the string and never parses it.
export function deriveSanitizerIdentity(): string {
  return `${SANITIZER_VERSION}-${deriveSanitizerSha256().slice(0, 16)}`;
}
