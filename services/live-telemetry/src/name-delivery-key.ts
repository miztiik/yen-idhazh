/** Which key names a confirmed snapshot of exactly these committed inputs? */
import { createHash } from "node:crypto";
import { rawDayFolder } from "./select-live-inputs";
import type { LiveInputs } from "./select-live-inputs";

// Everything the build and push run through, besides the data they read.
export const LIVE_REVISION_PATHS = [
  ".gitattributes", ".github/actions/publication-runtime", ".github/workflows/live-telemetry.yml",
  "config/data-delivery.json", "config/hono-server.json", "config/idhazh.json", "config/ledgers.json",
  "config/live-telemetry.json", "config/push-retry.json", "packages/common-contracts", "packages/data-delivery",
  "packages/ledger-file-writer", "services/live-telemetry", "services/serve-pipeline-apis",
] as const;

export function sourceNames(inputs: LiveInputs): string[] {
  const data = inputs.ledgers.flatMap(ledger => [
    ...ledger.indexes, ...ledger.days.map(day => rawDayFolder(ledger.registration.prefix, day)),
  ]);
  return [...new Set<string>([...LIVE_REVISION_PATHS, ...data])].sort();
}

export function deliveryKey(
  inputs: LiveInputs, liveTip: string, sources: readonly string[], objects: readonly (string | null)[],
): string {
  const evidence = [inputs.today, inputs.maxTailDays, liveTip, Bun.version, sources.map((name, at) => [name, objects[at]])];
  return `live-telemetry-${createHash("sha256").update(JSON.stringify(evidence)).digest("hex")}`;
}
