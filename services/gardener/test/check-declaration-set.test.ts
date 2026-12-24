/** Does each rule between declarations, or against a knob, refuse the set that breaks it, naming the breaker? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { checkDeclarationSet } from "../src/check-declaration-set";
import { GardenerDeclarationRefusal } from "../src/declare-gardener-refusals";
import type { DeclarationFacts } from "../src/read-declaration-facts";
import { buildDeclaration, buildGarden, COMMITTED_CONFIG } from "./build-gardener-config";
import type { Declaration } from "./build-gardener-config";

const FACTS: DeclarationFacts = {
  app: {
    collect: { seen_window_days: 90, published_window_days: 730 }, lens_weights: { window_days: 30 },
    similarity: { holdout_reach_days: 730 }, retention: { image_months: 13 },
  },
  console: { max_window_days: 366, window_presets: [1, 7, 14, 30, 90] },
  catalog: parseLedgerCatalog(JSON.parse(readFileSync(join(COMMITTED_CONFIG, "ledgers.json"), "utf8"))),
  ownedFiles: new Set(),
};

const retention = (changes: Declaration = {}) => buildDeclaration("retention", "active", { owns: ["state/other"], ...changes });
const owning = (folder: string, window: Declaration) => retention({ owns: [folder], window });
const days = (value: number) => ({ unit: "days", value });
const months = (value: number) => ({ unit: "months", value });
const compaction = (ledger: string, changes: Declaration = {}) => buildDeclaration("compaction", "active", {
  ledger, owns: [`state/raw/${ledger}`, `state/compact/${ledger}`], ...changes,
});
const trial = (changes: Declaration = {}) => compaction("gardener", {
  state_roots: ["state/pipeline-tests"], owns: ["state/raw/pipeline-tests/gardener", "state/compact/pipeline-tests/gardener"], ...changes,
});
const aggregate = (fullGrain: Declaration, summary: Declaration, changes: Declaration = {}) => retention({
  window: fullGrain, max_deletes_per_run: null, series: { "full-grain": fullGrain, aggregate: summary }, ...changes,
});
const nested = (ledger: string, folder: string, changes: Declaration = {}) =>
  compaction(ledger, { owns: [`state/raw/${folder}`, `state/compact/${folder}`], ...changes });
const yearly = (ledger: string, changes: Declaration = {}) => compaction(ledger, {
  monthly_window: { unit: "forever" }, monthly_keep_days: 93, yearly_keep_months: 36, yearly_prune_enable: true, ...changes,
});
const publishedReading = (days: number): Partial<DeclarationFacts> =>
  ({ app: { ...FACTS.app, collect: { seen_window_days: 90, published_window_days: days } } });

function refusalOf(tasks: Record<string, Declaration>, changes: Partial<DeclarationFacts> = {}): string | null {
  try {
    checkDeclarationSet(buildGarden(2, tasks).tasks, { ...FACTS, ...changes });
    return null;
  } catch (error) {
    if (!(error instanceof GardenerDeclarationRefusal)) throw error;
    return `${error.file} ${error.rule}`;
  }
}

describe("a set that breaks one rule", () => {
  test.each<[string, string, Record<string, Declaration>, Partial<DeclarationFacts>?]>([
    ["more-traces", "folder-owned-twice", { "more-traces": retention({ owns: ["state/traces/2026"] }), traces: retention({ owns: ["state/traces"] }) }],
    ["notes", "owns-a-file", { notes: retention({ owns: ["state/notes.txt"] }) }, { ownedFiles: new Set(["state/notes.txt"]) }],
    ["old-seen", "window-under-reader-days", { "old-seen": owning("state/seen", days(89)) }],
    ["compact-seen", "window-under-reader-days", { "compact-seen": compaction("seen", { daily_keep_days: 31, monthly_window: days(30) }) }],
    ["published", "window-under-reader-days", { published: owning("state/published", days(10_000)) }, publishedReading(-1)],
    ["compact-published", "window-under-reader-days", { "compact-published": compaction("published", { monthly_window: months(13) }) }, publishedReading(-1)],
    ["compact-published", "window-under-reader-days", { "compact-published": yearly("published") }, publishedReading(-1)],
    ["compact-published", "window-under-reader-days", { "compact-published": yearly("published") }, publishedReading(1009)],
    ["compact-counterfactual-scores", "window-under-reader-days",
      { "compact-counterfactual-scores": compaction("counterfactual-scores", { monthly_window: months(1) }) },
      { app: { ...FACTS.app, lens_weights: { window_days: 90 } } }],
    ["compact-content-similarity-judge-holdout-pairs", "window-under-reader-days", {
      "compact-content-similarity-judge-holdout-pairs": nested("holdout-pairs", "content-similarity-judge/holdout-pairs", { monthly_window: months(1) }),
    }],
    ["compact-feed-health", "window-under-console-read", { "compact-feed-health": compaction("feed-health", { monthly_window: months(12) }) }],
    ["traces", "folder-owned-twice", { traces: retention({ owns: ["state/traces"] }), "traces-copy": buildDeclaration("retention", "retired", { owns: ["state"] }) }],
    ["traces", "series-on-another-task", { traces: retention({ series: { "full-grain": days(7) } }) }],
    ["telemetry-aggregate", "series-not-the-tasks-trees", { "telemetry-aggregate": retention({ series: { "full-grain": days(7) } }) }],
    ["telemetry-aggregate", "series-not-the-tasks-trees", {
      "telemetry-aggregate": aggregate(months(14), months(24), { series: { "full-grain": months(14), aggregate: months(24), "public-copy": months(14) } }),
    }],
    ["telemetry-aggregate", "window-not-full-grain", { "telemetry-aggregate": aggregate(months(14), months(24), { window: months(15) }) }],
    ["telemetry-aggregate", "ceiling-with-series", { "telemetry-aggregate": aggregate(months(14), months(24), { max_deletes_per_run: 5 }) }],
    ["telemetry-aggregate", "summary-not-longer", { "telemetry-aggregate": aggregate(months(14), months(14)) }],
    ["telemetry-aggregate", "window-under-console-read", { "telemetry-aggregate": aggregate(months(13), months(24)) }],
    ["health", "window-under-console-read", { health: owning("state/feed-health", months(13)) }],
    ["digest-fragments", "picture-window-not-stated", { "digest-fragments": owning("state/fragments", days(389)) }],
    ["old-runs", "collection-misnamed", { "old-runs": buildDeclaration("collection") }],
    ["compact-gardeners", "compaction-misnamed", { "compact-gardeners": compaction("gardener") }],
    ["compact-pair-verdicts", "compaction-misnamed", { "compact-pair-verdicts": nested("pair-verdicts", "content-similarity-judge/pair-verdicts") }],
    ["compact-gardener", "explorer-reach-under-widest-preset", { "compact-gardener": yearly("gardener", { yearly_keep_months: 1 }) }],
    ["compact-gardener", "state-roots-not-state", { "compact-gardener": compaction("gardener", { state_roots: ["state/pipeline-tests"] }) }],
    ["compact-gardener", "explorer-months-unbounded", { "compact-gardener": compaction("gardener", { monthly_window: { unit: "forever" } }) }],
    ["compact-gardener", "explorer-reach-under-widest-preset", { "compact-gardener": compaction("gardener", { daily_keep_days: 31, monthly_window: months(1) }) }],
    ["compact-item-health", "reach-under-a-series", {
      "compact-item-health": compaction("item-health", { monthly_window: months(3) }), "telemetry-aggregate": aggregate(months(14), months(24)),
    }],
    ["compact-trial-gardener", "trial-roots-not-trial", { "compact-trial-gardener": trial({ state_roots: ["state"] }) }],
    ["compact-trial-gardener", "trial-owns-not-its-folders", { "compact-trial-gardener": trial({ owns: ["state/raw/gardener"] }) }],
    ["compact-trial-gardener", "trial-reach-under-trials-window", { "compact-trial-gardener": trial() }],
  // A defaulted parameter, so a row of three is not handed a `done` callback the test would wait on.
  ])("is refused at %s as %s", (task, rule, tasks, changes: Partial<DeclarationFacts> = {}) => {
    expect(refusalOf(tasks, changes)).toBe(`config/gardener/${task}.json ${rule}`);
  });

  test("by naming a ledger the registry does not hold is refused at the registry", () => {
    expect(refusalOf({}, { catalog: parseLedgerCatalog({ families: [] }) })).toBe("config/ledgers.json ledger-not-registered");
  });
});

test("a set on every boundary is accepted", () => {
  expect(refusalOf({
    "compact-trial-gardener": trial(),
    "digest-fragments": owning("state/fragments", days(390)),
    health: owning("state/feed-health", months(14)),
    "old-seen": owning("state/seen", days(90)),
    "telemetry-aggregate": aggregate(months(14), months(24), { owns: ["state/item-health"] }),
    traces: retention({ owns: ["state/traces"] }),
    "traces-archive": retention({ owns: ["state/traces-archive"] }),
    trials: owning("state/pipeline-tests/scratch", days(45)),
  })).toBeNull();
});

test("a compaction on every reach boundary is accepted", () => {
  expect(refusalOf({
    "compact-content-similarity-judge-pair-verdicts": nested("pair-verdicts", "content-similarity-judge/pair-verdicts"),
    "compact-feed-health": compaction("feed-health", { monthly_window: months(13) }),
  })).toBeNull();
});

test("a knob that reads every day is met by keeping every day", () => {
  expect(refusalOf({
    "compact-published": compaction("published", { monthly_window: { unit: "forever" }, monthly_keep_days: 93 }),
    "digest-fragments": owning("state/fragments", { unit: "forever" }),
  }, { app: { ...publishedReading(-1).app!, retention: { image_months: -1 } } })).toBeNull();
});
