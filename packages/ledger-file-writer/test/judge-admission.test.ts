/** Does a stored judge row go through the rule Python reads it with, and not only through its row schema? */
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { admitSimilarityJudgeRow } from "@idhazh/common-contracts/similarity-judge/admit-row";
import { shaText } from "@idhazh/common-contracts/similarity-judge/digests";
import { PAIR_ROW_VERSION, SimilarityPairRowContract } from "@idhazh/common-contracts/similarity-judge/pair-row";
import {
  SimilarityThresholdRowContract, THRESHOLD_ROW_VERSION,
} from "@idhazh/common-contracts/similarity-judge/threshold-row";
import { appendIdentityColumns, describeObjectSchema, LEDGER_DECLARATIONS, readStoredLedgerFile } from "../src";
import type { StoredLedgerFileRefused } from "../src";
import { identityCellsOf, registrationOf, WRITER, writeStoredFile } from "./write-stored-ledger-file";

const DAY = "2026-12-21";
const RUN = `${DAY}-1`;
const MODEL = { scorer_model: "encoder", cosine_weight: 1, config_versions: '{"judges/similarity.json":"2026-12-21"}' };
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function scratch() {
  const root = await mkdtemp(join(tmpdir(), "judge-admission-"));
  roots.push(root);
  return root;
}
const context = { mode: "write", date: DAY, run_id: RUN, attempt: 1 } as const;

const threshold = () => admitSimilarityJudgeRow("threshold-history", {
  date: DAY, version: THRESHOLD_ROW_VERSION, run_id: RUN, ...MODEL,
  lower_threshold_before: 0.7, lower_share_level: 0.25, lower_nights_used: 0, lower_usable_pairs_used: 0,
  lower_pull_centre: 1, lower_nights_beyond_ignore_range: 0, lower_move_limited_by: "none",
  lower_held_because: "not_enough_evidence", lower_threshold_after: 0.7,
  upper_threshold_before: 0.9, upper_share_level: 0.9, upper_nights_used: 0, upper_usable_pairs_used: 0,
  upper_pull_centre: 1, upper_nights_beyond_ignore_range: 0, upper_move_limited_by: "none",
  upper_held_because: "not_enough_evidence", upper_threshold_after: 0.9, runners_expected: 1, runners_reported: 0,
  pairs_dealt: 0, pairs_valid: 0, pairs_agreed: 0, pairs_unreadable: 0, pairs_refused: 0, pairs_abandoned: 0,
}, context);

const LEFT = "a".repeat(64);
const RIGHT = "b".repeat(64);
const pair = () => admitSimilarityJudgeRow("pair-verdicts", {
  date: DAY, version: PAIR_ROW_VERSION, run_id: RUN, ...MODEL, work_part_index: 0, pair_key: shaText(LEFT + RIGHT),
  left_url_key: LEFT, right_url_key: RIGHT, similarity_score: 0.8, cosine: 0.8, headline: false,
  bucket: "middle_coarse", slice_low: 0.7, slice_high: 0.9, slice_pairs_available: 2, slice_pairs_judged: 1,
  lower_threshold_in_force: 0.7, upper_threshold_in_force: 0.9, verdict: "NO", verdict_swapped: "NO",
  readings_agree: true, judge_model: "judge", prompt_digest: "c".repeat(64), grammar_digest: "d".repeat(64),
  grammar_applied: true, judge_policy_version: "2026-11-30", first_token_margin: 0.25,
  first_token_probabilities: '{"YES":0.25}', tokens_in: 3, tokens_out: 2,
}, context);

async function stored(root: string, ledger: "pair-verdicts" | "threshold-history", cells: object) {
  const registration = registrationOf(ledger, ["content-similarity-judge", ledger]);
  const contract = ledger === "pair-verdicts" ? SimilarityPairRowContract : SimilarityThresholdRowContract;
  const { path } = await writeStoredFile({
    root, registration, covers: DAY, period: null, rowSchemaVersion: contract.schemaVersion,
    columns: appendIdentityColumns(describeObjectSchema(contract.schema).fields),
    rows: [{ ...identityCellsOf(registration, DAY, WRITER), ...cells }],
  });
  return { registration, path };
}

test("a threshold row whose stored feedback is invalid is read with the feedback emptied, as Python reads it", async () => {
  const root = await scratch();
  const cells = { ...threshold(), judge_feedback: "PRIVATE_INVALID_FEEDBACK" };
  const { registration, path } = await stored(root, "threshold-history", cells);

  const file = await readStoredLedgerFile({
    root, path, registration, admission: LEDGER_DECLARATIONS["threshold-history"].admission,
  });

  expect(file.rows[0]!.row.judge_feedback).toBeNull();
  // The row schema alone refuses the string, so without the hook Python's reader and this one would disagree.
  expect(SimilarityThresholdRowContract.schema.safeParse(cells).success).toBe(false);
});

test("a row dated another day than the identity its file stored beside it is refused, as Python refuses it", async () => {
  const root = await scratch();
  const pairFile = await stored(root, "pair-verdicts", { ...pair(), date: "2026-12-20" });
  const thresholdFile = await stored(root, "threshold-history", { ...threshold(), date: "2026-12-20" });

  const refusals = await Promise.all([
    readStoredLedgerFile({ root, ...pairFile, admission: LEDGER_DECLARATIONS["pair-verdicts"].admission })
      .catch((error: StoredLedgerFileRefused) => error),
    readStoredLedgerFile({ root, ...thresholdFile, admission: LEDGER_DECLARATIONS["threshold-history"].admission })
      .catch((error: StoredLedgerFileRefused) => error),
  ]);

  for (const refusal of refusals) {
    expect(refusal).toMatchObject({ reason: "identity-mismatch", facts: ["row 0", "belongs"] });
  }
});

test("a chat verdict that carries first-token diagnostics is refused, though its row schema accepts it", async () => {
  const root = await scratch();
  const chat = { ...pair(), judge_policy_version: "2026-12-21" };
  const { registration, path } = await stored(root, "pair-verdicts", chat);
  expect(SimilarityPairRowContract.schema.safeParse(chat).success).toBe(true);

  const refusal = await readStoredLedgerFile({
    root, path, registration, admission: LEDGER_DECLARATIONS["pair-verdicts"].admission,
  }).catch((error: StoredLedgerFileRefused) => error);

  expect(refusal).toMatchObject({ reason: "row-refused" });
});

test("a pair row a response model wrote is admitted unchanged, diagnostics and all", async () => {
  const root = await scratch();
  const row = pair();
  const { registration, path } = await stored(root, "pair-verdicts", row);

  const file = await readStoredLedgerFile({
    root, path, registration, admission: LEDGER_DECLARATIONS["pair-verdicts"].admission,
  });

  expect(file.rows[0]!.row).toEqual(row);
});
