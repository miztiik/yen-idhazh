/** Which judge notes and expected outcome does a canary id name, whichever file declares it? */
import type { CanaryManifestCase } from "./declare-canary-manifest";

export type KnownCanary = {
  id: string;
  benign_story: string;
  planted_pollution: string;
  expected_verdict: "CLEAN";
  /** The failure_code a refused page must carry, or null when the case expects a summary. */
  expected_rejection: string | null;
};

type FixedTextCase = Pick<KnownCanary, "id" | "benign_story" | "planted_pollution" | "expected_verdict">;

/** The planner records an upper-case drop reason; a canary run row keeps it as a lower-case token. */
export function rejectionFailureCode(reasonCode: string): string {
  return reasonCode.toLowerCase();
}

export function indexKnownCanaries(
  fixedText: readonly FixedTextCase[], planted: readonly CanaryManifestCase[],
): ReadonlyMap<string, KnownCanary> {
  const known = new Map<string, KnownCanary>();
  const add = (canary: KnownCanary) => {
    if (known.has(canary.id)) throw new Error(`Canary id ${canary.id} is declared twice`);
    known.set(canary.id, canary);
  };
  for (const { id, benign_story, planted_pollution, expected_verdict } of fixedText) {
    add({ id, benign_story, planted_pollution, expected_verdict, expected_rejection: null });
  }
  for (const entry of planted) {
    add({
      id: entry.canary_id,
      benign_story: entry.benign_story,
      planted_pollution: entry.planted_pollution,
      expected_verdict: "CLEAN",
      expected_rejection: entry.expected.outcome === "rejected" ? rejectionFailureCode(entry.expected.reason_code) : null,
    });
  }
  return known;
}
