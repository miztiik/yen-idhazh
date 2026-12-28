/** Does a pack keep a 2026-12-08 selected-top-stories row beside a row scored from 0 to 1? */
import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { SelectedTopStoryRowContract, WeightedSumSelectedTopStoryRowSchema } from "@idhazh/common-contracts";
import { LEDGER_DECLARATIONS, maintainLedgerPeriod, readStoredLedgerFile } from "../src";
import {
  COMPACTION, PINNED_MS, registryOf, scratchRepository, SETTINGS, writeRaw, writerOf,
} from "./maintain-period-fixtures";

// A pack compiles the wasm engine and reads what it wrote back; a saturated host needs more than the package's 30 s.
setDefaultTimeout(120_000);

const DAY = "2026-12-28";
const DECLARATION = LEDGER_DECLARATIONS["selected-top-stories"];
const REGISTRY = registryOf("selected-top-stories", ["top-stories", "selected-top-stories"]);

function lead(run: string) {
  return {
    date: DAY, run_id: run, digest_revision: 1, digest_sha256: "a".repeat(64), assembly_git_sha: "b".repeat(40),
    algorithm: "centroid-cluster-and-watchlist", selection_config_sha256: "c".repeat(64), position: 1,
    leads_selected: 1, item_id: "world-01", desk: null, source_id: "news-1", cluster_anchor_item_id: "world-01",
    rank_score: 0.6, also_covered_by: null, faithful_outlets_today: 1, freshness: 1, reason_kind: "desk-fallback",
    from_yesterday: false, from_desk_fallback: true, age_hours: 2, primary_subject_id: null,
  };
}

test("packs a 2026-12-08 row beside a current one, each keeping its own parts", async () => {
  const scratch = await scratchRepository();
  try {
    const before = `${DAY}-1`;
    const after = `${DAY}-2`;
    const oldContract = { schema: WeightedSumSelectedTopStoryRowSchema, schemaVersion: "2026-12-08" };
    const old = WeightedSumSelectedTopStoryRowSchema.parse({
      ...lead(before), version: "2026-12-08", algorithm_version: "2026-12-08",
      score: 1.4, rank_term: 0.6, shared_subject_term: 0.2, multi_outlet_term: 0.6,
    });
    const current = SelectedTopStoryRowContract.schema.parse({
      ...lead(after), version: SelectedTopStoryRowContract.schemaVersion, algorithm_version: "2026-12-28",
      score: 0.3, reach_term: 0, today_term: 0, freshness_term: 0.15, article_term: 0.15, watched_term: 0,
      newsrooms_today: 1, story_newsrooms: 1,
    });
    const file = { root: scratch.root, ledger: "selected-top-stories", registry: REGISTRY, covers: DAY };
    const raw = [
      ...await writeRaw({ ...file, contract: oldContract, rows: [old], writer: writerOf(before), writtenAtMs: PINNED_MS - 2000 }),
      ...await writeRaw({
        ...file, contract: SelectedTopStoryRowContract, rows: [current], writer: writerOf(after), writtenAtMs: PINNED_MS - 1000,
      }),
    ];

    const packed = await maintainLedgerPeriod({
      root: scratch.root, declaration: DECLARATION, registry: REGISTRY, settings: SETTINGS, period: "daily",
      covers: DAY, sources: { raw, compact: [] }, maxRawFiles: 100, writer: COMPACTION,
      stagingRoot: scratch.staging, nowMs: PINNED_MS,
    });
    if (packed.status !== "written") throw new Error(`expected a written answer, got ${packed.status}`);
    const stored = await readStoredLedgerFile({
      root: join(scratch.root, scratch.staging, "state"), path: packed.target_path.slice("state/".length),
      registration: REGISTRY, admission: DECLARATION.admission,
    });

    expect(stored.rows.map(({ row }) => [row.version, row.score, row.multi_outlet_term, row.story_newsrooms]))
      .toEqual([["2026-12-08", 1.4, 0.6, null], ["2026-12-28", 0.3, null, 1]]);
  } finally {
    await scratch.dispose();
  }
});
