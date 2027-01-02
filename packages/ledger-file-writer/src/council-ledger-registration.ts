/** Resolves the Council inputs against the ledger registry and known read formats. */
import {
  CANARY_RUN_VERSION, CANARY_VERDICT_VERSION, ItemHealthRowContract, RelPathSchema,
  SUMMARY_QUALITY_RATING_ROW_VERSION, TOPIC_TREE_CASES_ROW_VERSION, TOPIC_TREE_VERDICTS_ROW_VERSION,
} from "@idhazh/common-contracts";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { LedgerRegistration } from "./ledger-types";
import { validateRegistration } from "./registration";
import { regularLedgerPath } from "./regular-ledger-path";
import { similarityJudgeLedgerContract } from "./judge-ledger-contract";

// Only the stored-format ceiling and settlement key are needed here; callers own the payloads.
const pair = similarityJudgeLedgerContract("pair-verdicts")!;
const threshold = similarityJudgeLedgerContract("threshold-history")!;
const LEDGERS = {
  "canary-runs": {
    family: "model-guardrails", version: CANARY_RUN_VERSION, key: ["run_id", "canary_id"],
  },
  "canary-verdicts": {
    family: "model-guardrails", version: CANARY_VERDICT_VERSION, key: ["canary_run_id", "canary_id"],
  },
  "pair-verdicts": {
    family: "content-similarity-judge", version: pair.schemaVersion, key: pair.settleKey,
  },
  "threshold-history": {
    family: "content-similarity-judge", version: threshold.schemaVersion, key: threshold.settleKey,
  },
  "topic-tree-cases": {
    family: "topic-tree-cases", version: TOPIC_TREE_CASES_ROW_VERSION, key: ["run_id", "case_id"],
  },
  "topic-tree-verdicts": {
    family: "topic-tree-verdicts", version: TOPIC_TREE_VERDICTS_ROW_VERSION, key: ["run_id", "case_id"],
  },
  "item-health": {
    family: "item-health", version: ItemHealthRowContract.schemaVersion, key: ["run_id", "item_id"],
  },
  "summary-quality-ratings": {
    family: "summary-quality-judge", version: SUMMARY_QUALITY_RATING_ROW_VERSION,
    key: ["run_id", "item_id", "digest_run_id", "case_kind"],
  },
} as const;
type CouncilLedgerName = keyof typeof LEDGERS;
export type CouncilLedgerSpec = (typeof LEDGERS)[CouncilLedgerName] & { name: CouncilLedgerName };

export function resolveCouncilLedger(name: string): CouncilLedgerSpec {
  for (const [ledger, spec] of Object.entries(LEDGERS)) {
    if (name === ledger || name === `${spec.family}-${ledger}`) {
      return { ...spec, name: ledger as CouncilLedgerName };
    }
  }
  throw new Error("Not a registered Council input ledger");
}

const RegistrySchema = z.object({
  families: z.array(z.object({
    name: z.string(),
    lifecycle_status: z.enum(["active", "paused", "retired"]),
    ledgers: z.array(z.object({
      name: z.string(), grain: z.string(), prefix: z.array(z.string()).nullable(),
    })),
  })),
});
type LedgerRegistry = z.infer<typeof RegistrySchema>;

export async function readCouncilRegistry(configRoot: string): Promise<LedgerRegistry> {
  const path = await regularLedgerPath(configRoot, "ledgers.json", "file",
    () => new Error("Council ledger registry must be a regular file"));
  return RegistrySchema.parse(JSON.parse(await readFile(path, "utf8")));
}

export function registerCouncilLedger(registry: LedgerRegistry, spec: CouncilLedgerSpec): LedgerRegistration {
  const matches = registry.families.flatMap(family =>
    family.ledgers.filter(entry => entry.name === spec.name).map(entry => ({ family, entry })),
  );
  const match = matches[0];
  if (matches.length !== 1 || match?.family.name !== spec.family
    || match.entry.grain !== "raw-and-compact" || match.entry.prefix === null) {
    throw new Error(`${spec.name} must have one raw-and-compact registration in ${spec.family}`);
  }
  const registration: LedgerRegistration = {
    name: spec.name, family: spec.family, lifecycle_status: match.family.lifecycle_status,
    grain: match.entry.grain, prefix: match.entry.prefix,
  };
  validateRegistration(spec.name, registration);
  RelPathSchema.parse(registration.prefix.join("/"));
  return registration;
}
