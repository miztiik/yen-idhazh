/** Can this package prove which article and summary one ledger row was scored on? */
import { join } from "node:path";
import { EvidenceItemSchema, evidenceName } from "@idhazh/common-contracts/schemas/evidence-item";
import type { EvidenceItem } from "@idhazh/common-contracts/schemas/evidence-item";
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";
import { readTextIfPresent } from "./read-reference-files";

export const EVIDENCE_ROOT = "backend/var/evidence";
export const REFUSALS = {
  noDigest: "this row was scored before the run recorded which text it read, so nothing here can prove an article is that text",
  notHeld: "this package holds no evidence for this measurement",
  unreadable: "this evidence file does not match its own digest, so its text was changed",
  differentText: "this evidence names a different premise from the one the ledger row was scored on",
} as const;

export type Evidence = { item: EvidenceItem; refusal: null } | { item: null; refusal: string };

/** The places a run writes and a download lands, named for one day and each of its shards. */
function candidates(directory: string, date: string, maxShards: number): string[] {
  const shards = Array.from({ length: maxShards }, (_, shard) => `evidence-${shard}`);
  return [directory, join(directory, date), ...shards.map(shard => join(directory, shard)),
    ...shards.map(shard => join(directory, date, shard))];
}

export async function findLabelEvidence(directory: string, row: EvalRow, maxShards: number): Promise<Evidence> {
  if (!row.source_digest) return { item: null, refusal: REFUSALS.noDigest };
  for (const place of candidates(directory, row.date, maxShards)) {
    let item: EvidenceItem;
    try {
      const text = await readTextIfPresent(join(place, evidenceName(row)));
      if (text === null) continue;
      item = EvidenceItemSchema.parse(JSON.parse(text));
    } catch {
      return { item: null, refusal: REFUSALS.unreadable };
    }
    return item.source_digest === row.source_digest ? { item, refusal: null }
      : { item: null, refusal: REFUSALS.differentText };
  }
  return { item: null, refusal: REFUSALS.notHeld };
}
