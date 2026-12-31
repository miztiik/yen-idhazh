/** Has an upstream file changed since its cases were copied, and which cases' text has left it? */
import { createHash } from "node:crypto";
import type { ModelSelectionCase, UpstreamPin } from "./declare-model-selection-canaries";

export type UpstreamDrift = {
  source: string;
  file: "unchanged" | "changed" | "unreadable";
  missing_case_ids: string[];
};

function collectStrings(value: unknown, found: string[] = []): string[] {
  if (typeof value === "string") found.push(value);
  else if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) collectStrings(child, found);
  }
  return found;
}

/** `bytes` is the current upstream file, or null when it could not be fetched. */
export function compareUpstreamFile(
  source: string, pin: UpstreamPin, bytes: Uint8Array | null, cases: readonly ModelSelectionCase[],
): UpstreamDrift {
  const unreadable: UpstreamDrift = { source, file: "unreadable", missing_case_ids: [] };
  if (bytes === null) return unreadable;
  let strings: string[];
  try {
    strings = collectStrings(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  } catch {
    return unreadable;
  }
  return {
    source,
    file: createHash("sha256").update(bytes).digest("hex") === pin.file_sha256 ? "unchanged" : "changed",
    missing_case_ids: cases
      .filter(entry => entry.origin?.source === source && !strings.some(text => text.includes(entry.origin!.text)))
      .map(entry => entry.id),
  };
}
