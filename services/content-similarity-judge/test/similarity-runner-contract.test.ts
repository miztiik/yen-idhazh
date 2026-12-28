/** Preserve every runner fixture and refusal formerly held by the Python contract. */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { z } from "zod";
import {
  RUNNER_COLUMNS, RUNNER_VERSION, SimilarityRunnerRowSchema, readSimilarityRunner,
} from "../src/declare-similarity-runner-row";
import { measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { SimilarityStartupSchema, SimilarityResultSchema } from "../src/declare-similarity-shard";
import { DRAW_COLUMNS, similaritySlots } from "../src/read-prepared-pairs";
import { verifySimilarityOutput } from "../src/verify-similarity-output";
import { MAX_CANARY_REASONS_CHARS, MAX_REASON_CHARS } from "../src/declare-similarity-reasons";
import { SimilarityPairRowSchema, typedPairRow } from "../src/declare-similarity-pair-row";
import { SimilarityThresholdRowSchema } from "../src/declare-similarity-threshold-row";
import { readPairCsv } from "../src/read-prepared-pairs";

const FIXTURES = join(import.meta.dir, "../../../tests/fixtures/contracts/story-similarity-runner-report");
const runner = async (name = "a-runner-that-read-its-pairs") =>
  SimilarityRunnerRowSchema.parse(JSON.parse(await readFile(join(FIXTURES, `${name}.json`), "utf8")));
const csv = (row: object, columns = RUNNER_COLUMNS) => Buffer.from(stringify([row], { header: true, columns }));
const policies = ["2026-11-05", "2026-11-30", "2026-12-10", "2026-12-21"] as const;
const current = (policy: string) => ({
  date: "2026-09-19", run_id: "2026-09-19-1", work_part_index: 0,
  pairs_dealt: 4, pairs_valid: 2, pairs_agreed: 1, pairs_unreadable: 0,
  pairs_refused: 2, pairs_abandoned: 0, disagreement_rate: 0.5, unclear_rate: 1.0,
  judge_policy_version: policy,
});

test("old runner cells read null and new canary notes round-trip as one CSV cell", () => {
  const old = SimilarityRunnerRowSchema.parse(current("2026-12-10"));
  const oldColumns = RUNNER_COLUMNS.filter(column => column !== "canary_reasons");
  expect(readSimilarityRunner(csv(old, oldColumns)).canary_reasons).toBeNull();
  const payload = { ...old, canary_answers: '{"different-1":["NO","UNCLEAR",null,null,812,0]}',
    canary_reasons: '{"different-1":["Different event, \\"not\\" the same.","Insufficient detail."]}' };
  expect(readSimilarityRunner(csv(payload))).toEqual(SimilarityRunnerRowSchema.parse(payload));
  expect(JSON.parse(payload.canary_answers)["different-1"]).toHaveLength(6);
});

test("runner and threshold notes share strict shape, charset, bounds and answer checks", async () => {
  const threshold = JSON.parse(await readFile(join(import.meta.dir,
    "../../../tests/fixtures/contracts/story-similarity-threshold-history-row/a-night-that-held-both-thresholds.json"), "utf8"));
  expect(SimilarityThresholdRowSchema.parse(threshold).canary_reasons).toBeNull();
  const runnerPayload = current("2026-12-10");
  const canary_answers = '{"different-1":["NO","UNCLEAR",null,null,812,0]}';
  const invalid = ["not-json", "{}", "[]", '{"different-1":["One."]}', '{"different-1":[1,null]}',
    '{"different-1":["",null]}', '{"different-1":["line\\nbreak",null]}',
    '{"different-1":["trailing\\n",null]}', '{"different-1":["\\u00e9",null]}',
    '{"different-1":["\\u007f",null]}', '{"different-1": ["Not compact.",null]}',
    '{"different-1":["First.",null],"different-1":["Last.",null]}',
    JSON.stringify({ "different-1": ["x".repeat(MAX_REASON_CHARS + 1), null] }),
    " ".repeat(MAX_CANARY_REASONS_CHARS + 1),
    JSON.stringify(Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`different-${i}`, [null, null]]))),
    JSON.stringify({ ["x".repeat(129)]: [null, null] }),
  ];
  for (const [schema, base] of [[SimilarityRunnerRowSchema, runnerPayload],
    [SimilarityThresholdRowSchema, threshold]] as const) {
    expect(schema.parse({ ...base, canary_answers, canary_reasons:
      JSON.stringify({ "different-1": ["x".repeat(MAX_REASON_CHARS), null] }) }).canary_reasons).not.toBeNull();
    for (const canary_reasons of invalid) {
      expect(schema.safeParse({ ...base, canary_answers, canary_reasons }).success).toBe(false);
    }
    for (const answers of [null, '{"other-1":["NO","NO",null,null,812,0]}',
      '{"different-1":["YES","NO",null,null,812,0]}', '{"different-1":[null,"NO",null,null,812,0]}',
      '{"different-1":["NO","YES",null,null,812,0]}']) {
      expect(() => schema.parse({ ...base, canary_answers: answers,
        canary_reasons: '{"different-1":["Different event.","Different event."]}' })).toThrow();
    }
  }
});

test("pair reasons validate both orders and old CSV headers read null", async () => {
  const base = JSON.parse(await readFile(join(import.meta.dir,
    "../../../tests/fixtures/contracts/story-similarity-pair-verdict/a-judged-pair-with-its-slice-and-chance.json"), "utf8"));
  expect(SimilarityPairRowSchema.parse(base).verdict_reason).toBeNull();
  const payload = { ...base, verdict: "NO", verdict_swapped: "UNCLEAR", readings_agree: false,
    verdict_reason: "Different event.", verdict_swapped_reason: "Insufficient detail." };
  expect(SimilarityPairRowSchema.parse(payload).verdict_swapped_reason).toBe("Insufficient detail.");
  for (const reason of ["", "x".repeat(MAX_REASON_CHARS + 1), "\t", "\n", "trailing\n", "\u007f", "\u00e9", 1]) {
    for (const field of ["verdict_reason", "verdict_swapped_reason"]) {
      expect(() => SimilarityPairRowSchema.parse({ ...payload, [field]: reason })).toThrow();
    }
  }
  for (const verdict of ["YES", null]) {
    expect(() => SimilarityPairRowSchema.parse({ ...payload, verdict })).toThrow();
    expect(() => SimilarityPairRowSchema.parse({ ...payload, verdict_swapped: verdict })).toThrow();
  }
  const oldColumns = DRAW_COLUMNS.filter(column =>
    !["rescaled_score", "verdict_reason", "verdict_swapped_reason"].includes(column));
  const bytes = Buffer.from(stringify([base], { header: true, columns: [...oldColumns],
    cast: { boolean: (value: boolean) => value ? "True" : "False" } }));
  const old = typedPairRow(readPairCsv(bytes, true)[0]!);
  expect([old.verdict_reason, old.verdict_swapped_reason]).toEqual([null, null]);
});

test("a runner round-trips every cell through the CSV file it ships", async () => {
  const row = await runner();
  const bytes = csv(row);
  expect(readSimilarityRunner(bytes)).toEqual(row);
  expect(bytes.toString().trimEnd().split("\n")).toHaveLength(2);
});
for (const ending of ["pairs_valid", "pairs_refused", "pairs_unreadable", "pairs_abandoned"] as const) {
  test(`a runner refuses a funnel with one extra ${ending}`, async () => {
    const row = await runner();
    expect(row.pairs_dealt).toBe(row.pairs_valid + row.pairs_refused + row.pairs_unreadable + row.pairs_abandoned);
    expect(() => SimilarityRunnerRowSchema.parse({ ...row, [ending]: row[ending] + 1 })).toThrow();
  });
}
test("a runner cannot agree more pairs than it found valid", async () => {
  const row = await runner();
  expect(() => SimilarityRunnerRowSchema.parse({ ...row, pairs_agreed: row.pairs_valid + 1 })).toThrow();
});
test("a rate over no pairs is empty rather than zero", async () => {
  const row = await runner("a-runner-that-was-dealt-nothing");
  expect(row.pairs_dealt).toBe(0);
  expect([row.disagreement_rate, row.unclear_rate, row.first_token_margin_median,
    row.decode_seconds_total, row.decode_seconds_max, row.judge_model]).toEqual(Array(6).fill(null));
  const [cells] = parse(csv(row), { columns: true }) as Record<string, string>[];
  expect([cells!.disagreement_rate, cells!.unclear_rate]).toEqual(["", ""]);
  expect(readSimilarityRunner(csv(row))).toEqual(row);
});
for (const policy of policies) {
  test(`policy ${policy} checks the valid-pair denominator and absent measurements`, () => {
    const payload = current(policy);
    const row = SimilarityRunnerRowSchema.parse(payload);
    expect(readSimilarityRunner(csv(row))).toEqual(row);
    for (const disagreement_rate of [null, 0, 0.25]) {
      expect(() => SimilarityRunnerRowSchema.parse({ ...payload, disagreement_rate })).toThrow();
    }
    expect(() => SimilarityRunnerRowSchema.parse({ ...payload, unclear_rate: null })).toThrow();
    if (policy === "2026-12-10" || policy === "2026-12-21") {
      expect(() => SimilarityRunnerRowSchema.parse({ ...payload, first_token_margin_median: 0.5 }))
        .toThrow("native token diagnostics");
    }
  });
}
test("the model can be retired but cannot be a path", async () => {
  const payload = await runner();
  const row = SimilarityRunnerRowSchema.parse({ ...payload, judge_model: "a-model-this-repository-does-not-ship" });
  expect(row.judge_model).toBe("a-model-this-repository-does-not-ship");
  expect(readSimilarityRunner(csv(row))).toEqual(row);
  expect(() => SimilarityRunnerRowSchema.parse({ ...payload, judge_model: "../weights" })).toThrow();
});
test("known answers preserve JSON quotes and commas in one CSV cell", async () => {
  const canary_answers = '{"same-1":["YES","YES",0.9810234,0.993,812,2]}';
  const row = SimilarityRunnerRowSchema.parse({ ...await runner(), canary_answers });
  const bytes = csv(row);
  expect(readSimilarityRunner(bytes)).toEqual(row);
  expect((parse(bytes, { columns: true }) as Record<string, string>[])[0]!.canary_answers).toBe(canary_answers);
  expect(bytes.toString().trimEnd().split("\n")).toHaveLength(2);
});
test("a runner cannot claim a known answer from another runner", async () => {
  const row = await runner();
  expect(() => SimilarityRunnerRowSchema.parse({
    ...row, canary_answers: '{"same-1":["YES","YES",0.9810234,0.993,812,3]}',
  })).toThrow();
});
test("an old report omits newer columns without losing values", async () => {
  const row = await runner();
  expect([row.canary_answers, row.pairs_timed_out]).toEqual([null, null]);
  expect(readSimilarityRunner(csv(row, RUNNER_COLUMNS.filter(name =>
    !["canary_answers", "pairs_timed_out"].includes(name))))).toEqual(row);
});
test("timeouts cannot exceed abandoned pairs", async () => {
  const row = await runner();
  expect(() => SimilarityRunnerRowSchema.parse({ ...row, pairs_timed_out: row.pairs_abandoned + 1 })).toThrow();
});
test("runner JSON Schema retains its stem, stamp and exact ordered columns", () => {
  const schema = z.toJSONSchema(SimilarityRunnerRowSchema);
  expect(schema.$id).toBe("story-similarity-runner-report.schema.json");
  expect(schema.version).toBe(RUNNER_VERSION);
  expect(Object.keys(schema.properties!)).toEqual(RUNNER_COLUMNS);
  expect(SimilarityRunnerRowSchema.parse(current(policies[2])).version).toBe(RUNNER_VERSION);
});
test("CSV admission refuses unknown, duplicate, missing required columns and extra records", async () => {
  const row = await runner();
  for (const bytes of [
    csv({ ...row, destination: "https://invalid.test" }, [...RUNNER_COLUMNS, "destination"]),
    csv(row, [...RUNNER_COLUMNS, "pairs_dealt"]),
    csv(row, RUNNER_COLUMNS.filter(name => name !== "pairs_dealt")),
    Buffer.from(stringify([row, row], { header: true, columns: RUNNER_COLUMNS })),
  ]) expect(() => readSimilarityRunner(bytes)).toThrow();
});

test("output verification reads the real prepared files and refuses runner-only contract violations", async () => {
  const root = await mkdtemp(join(tmpdir(), "similarity-runner-"));
  try {
    const cell = { date: "2026-09-19", run_id: "2026-09-19-1", attempt: 1, git_sha: "a".repeat(40),
      judge_id: "content-similarity-judge" as const, shard: 0, shards: 1 };
    const slots = similaritySlots(cell, false);
    const invocation = `backend/var/council/${slots.invocation}`;
    const write = async (path: string, bytes: Buffer) => {
      const target = join(root, invocation, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes);
    };
    const left_url_key = "b".repeat(64), right_url_key = "c".repeat(64);
    const pair = { ...Object.fromEntries(DRAW_COLUMNS.map(name => [name, ""])),
      version: "2026-12-11", date: cell.date, run_id: cell.run_id, work_part_index: "0",
      left_url_key, right_url_key, pair_key: measureBytes(Buffer.from(left_url_key + right_url_key)).sha256,
      readings_agree: "False" };
    const draw = Buffer.from(stringify([pair], { header: true, columns: [...DRAW_COLUMNS] }));
    const receipt = Buffer.from(JSON.stringify({ ...cell, version: "2026-11-05", state: "ready",
      files: [{ path: slots.legacy, ...measureBytes(draw) }] }));
    // The ready receipt has no shard field.
    const receiptRaw = JSON.parse(receipt.toString());
    delete receiptRaw.shard;
    const ready = Buffer.from(JSON.stringify(receiptRaw));
    await write(slots.legacy, draw);
    await write(slots.receipt, ready);
    const startup = SimilarityStartupSchema.parse({
      identity: { ...cell, preparation_sha256: measureBytes(ready).sha256 },
      trial: false, deadline_uptime_ms: 1,
      model: { model_id: "fixture-judge", models_file: "models/fixture.json",
        preset_sha256: "d".repeat(64), weights_sha256: "e".repeat(64), server_overrides: {} },
    });
    const verdict = Buffer.from(stringify([{ ...pair, verdict: "YES", verdict_swapped: "YES",
      readings_agree: "True", grammar_applied: "True", judge_model: "fixture-judge" }],
    { header: true, columns: [...DRAW_COLUMNS] }));
    await write(slots.verdict, verdict);
    const payload = { ...current("2026-12-10"), pairs_dealt: 1, pairs_valid: 1,
      pairs_agreed: 1, pairs_refused: 0, disagreement_rate: 0, unclear_rate: 0 };
    for (const changed of [{}, { first_token_margin_median: 0.5 },
      { canary_answers: '{"same-1":["YES","YES",null,null,812,1]}' }]) {
      const bytes = csv({ ...SimilarityRunnerRowSchema.parse(payload), ...changed });
      await write(slots.runner, bytes);
      const result = SimilarityResultSchema.parse({ ...startup.identity, outcome: "completed",
        verdict_file: measureBytes(verdict), runner_file: measureBytes(bytes),
        model_calls: 2, tokens_in: 0, tokens_out: 0, model_seconds: 0,
        drawn_pairs_per_minute: null, cgroup_nr_throttled: null, cgroup_throttled_usec: null });
      if (Object.keys(changed).length === 0) {
        expect((await verifySimilarityOutput(root, startup, result)).completedCount).toBe(1);
      } else {
        await expect(verifySimilarityOutput(root, startup, result)).rejects.toThrow();
      }
    }
    const runnerBytes = csv(SimilarityRunnerRowSchema.parse(payload));
    await write(slots.runner, runnerBytes);
    for (const [answer, reason] of [["YES", "Different event."], ["NO", "trailing\n"],
      ["NO", "\u00e9"], ["NO", "x".repeat(MAX_REASON_CHARS + 1)]]) {
      for (const field of ["verdict_reason", "verdict_swapped_reason"]) {
        const returned = Buffer.from(stringify([{ ...pair, verdict: answer, verdict_swapped: answer,
          readings_agree: "True", grammar_applied: "True", judge_model: "fixture-judge", [field]: reason }],
        { header: true, columns: [...DRAW_COLUMNS] }));
        await write(slots.verdict, returned);
        const result = SimilarityResultSchema.parse({ ...startup.identity, outcome: "completed",
          verdict_file: measureBytes(returned), runner_file: measureBytes(runnerBytes),
          model_calls: 2, tokens_in: 0, tokens_out: 0, model_seconds: 0,
          drawn_pairs_per_minute: null, cgroup_nr_throttled: null, cgroup_throttled_usec: null });
        await expect(verifySimilarityOutput(root, startup, result)).rejects.toThrow("Returned reason");
      }
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
