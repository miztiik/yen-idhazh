/** Which bought cases' text is no longer in the upstream file it was copied from? */
import type { ModelSelectionCase } from "./declare-model-selection-canaries";

export type UpstreamDrift = {
  source: string;
  readable: boolean;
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
export function compareUpstreamCases(
  source: string, bytes: Uint8Array | null, cases: readonly ModelSelectionCase[],
): UpstreamDrift {
  const unreadable: UpstreamDrift = { source, readable: false, missing_case_ids: [] };
  if (bytes === null) return unreadable;
  let strings: string[];
  try {
    strings = collectStrings(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  } catch {
    return unreadable;
  }
  return {
    source,
    readable: true,
    missing_case_ids: cases
      .filter(entry => entry.origin?.source === source && !strings.some(text => text.includes(entry.origin!.text)))
      .map(entry => entry.id),
  };
}
