/** Does config/ledgers.json file every ledger once, in its own family, where its writers expect it? */
import { parseLedgerCatalog, type LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { LedgerNameSchema } from "@idhazh/common-contracts/schemas/envelope";
import { z } from "zod";
import { LEDGER_DECLARATIONS } from "../../../../packages/ledger-file-writer/src/declare-ledger-settlement";
import { type ConfigCheck, holdValue, refuse, requireThat } from "../declare-config-check";
import type { ConfigTree } from "../read-config-tree";

const FILE = "ledgers.json";
type LedgerName = z.infer<typeof LedgerNameSchema>;

// The ledgers filed inside a family; every other ledger is a family of its own.
const FAMILY_MEMBERS: Partial<Record<LedgerName, string>> = {
  "holdout-pairs": "content-similarity-judge", "pair-verdicts": "content-similarity-judge",
  "threshold-history": "content-similarity-judge", "discovered-articles": "feed-ingest-plan",
  "selected-articles": "feed-ingest-plan", "rejected-articles": "feed-ingest-plan",
  "feed-health-state": "feed-ingest-plan", "plan-runs": "feed-ingest-plan", "canary-runs": "model-guardrails",
  "canary-verdicts": "model-guardrails", "selected-top-stories": "top-stories", "selection-runs": "top-stories",
  "summary-quality-ratings": "summary-quality-judge",
};
// Everything else files under raw and compact; a new tree filed by day is a decision, not an accident.
const FILED_BY_DAY: Partial<Record<LedgerName, string>> = {
  traces: "tree", "digest-fragments": "tree",
  // One file the newest run replaces, so nothing in it grows with the repository.
  "topic-tree-view": "tree",
};
// The console reads these from the Data explorer's compact files.
const SHOWN_IN_THE_EXPLORER = [
  "task-performance", "pair-verdicts", "threshold-history", "run-shards", "seen", "feed-health", "feed-retirements",
  "visual-design-attempts", "item-health", "harvest-corpus-runs", "summary-quality-evals", "published",
  "counterfactual-scores", "selected-top-stories", "selection-runs", "thinkle-runs", "summary-quality-ratings",
];

const Suffixes = z.object({
  families: z.array(z.object({ ledgers: z.array(z.object({ name: z.string(), suffix: z.string().nullish() })) })),
});

export async function readLedgerCatalog(tree: ConfigTree): Promise<LedgerCatalog> {
  try { return parseLedgerCatalog(await tree.json(FILE)); }
  catch (error) { return refuse(FILE, error instanceof Error ? error.message : String(error)); }
}

export const ledgerRegistryCheck: ConfigCheck = {
  name: "ledger registry",
  files: () => [FILE],
  async run(tree) {
    const catalog = await readLedgerCatalog(tree);
    const suffixes = new Map(holdValue(FILE, Suffixes, await tree.json(FILE)).families
      .flatMap((family) => family.ledgers).map((entry) => [entry.name, entry.suffix ?? null]));
    const unknown = catalog.entries.filter((entry) => !LedgerNameSchema.safeParse(entry.name).success);
    requireThat(unknown.length === 0, FILE, `no writer declares ${unknown.map((entry) => entry.name).join(", ")}`);
    const missing = LedgerNameSchema.options.filter((name) => catalog.get(name) === undefined);
    requireThat(missing.length === 0, FILE, `no entry for ${missing.join(", ")}`);
    for (const family of catalog.families) {
      for (const entry of family.ledgers) {
        const name = entry.name as LedgerName;
        const expected = FAMILY_MEMBERS[name] ?? name;
        requireThat(family.name === expected, FILE, `${name} belongs to family ${expected}, not ${family.name}`);
        const suffix = suffixes.get(name);
        const filing = entry.grain === "raw-and-compact" ? undefined : [entry.grain, suffix].filter(Boolean).join(" ");
        requireThat(filing === FILED_BY_DAY[name], FILE,
          `${name} files as ${filing ?? "raw-and-compact"}; writers expect ${FILED_BY_DAY[name] ?? "raw-and-compact"}`);
        requireThat(filing === undefined || entry.prefix === name, FILE, `${name} must stay at state/${name}`);
        requireThat(filing !== undefined || Object.hasOwn(LEDGER_DECLARATIONS, name), FILE,
          `${name} is raw-and-compact and the ledger writer declares no settlement for it`);
      }
    }
    for (const name of SHOWN_IN_THE_EXPLORER) {
      requireThat(catalog.require(name).publish_to_data_explorer, FILE, `${name} must stay in the Data explorer`);
    }
    for (const name of ["pair-verdicts", "threshold-history"]) {
      requireThat(catalog.require(name).prefix === `content-similarity-judge/${name}`, FILE,
        `${name} must file at content-similarity-judge/${name}`);
    }
    requireThat(catalog.require("task-performance").prefix === "task-performance", FILE,
      "task-performance must file at task-performance");
  },
};
