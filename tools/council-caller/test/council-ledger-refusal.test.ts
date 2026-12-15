/** Do validated ledger names survive an owner-only refusal without weakening whole-night integrity boundaries? */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CANARY_VERDICT_VERSION, CanaryVerdictRowContract, CanaryVerdictRowSchema, COUNCIL_FILE_VERSION, COUNCIL_RUN_RECORD_VERSION,
  CouncilPreparationReceiptSchema, CouncilRunRecordContract,
} from "@idhazh/common-contracts";
import { SIMILARITY_JUDGE_ID } from "@idhazh/content-similarity-judge/contracts";
import { CouncilLedgerEvidenceRefused, CouncilLedgerSourceCorrupt, CouncilLedgerSourceMissing } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration } from "@idhazh/ledger-file-writer";
import { GUARDRAILS_JUDGE_ID } from "@idhazh/model-guardrails/prepared-contracts";
import { COUNCIL_DIRECTORY, councilShardSlots, PreparedWorkRefused } from "@idhazh/serve-pipeline-apis/council-files";
import type { AdmittedWorkDay } from "../src/admit-council-artifacts";
import { decodeCouncilRecord } from "../src/council-preparation-files";
import { fileCouncilRecords } from "../src/file-council-records";
import { openLedgerOwnerFinder, TENANT_LEDGERS } from "../src/find-ledger-owner";
import { sealCouncilBatch } from "../src/seal-council-delivery";
import { openNightSettlement, settleCouncilDay } from "../src/settle-council-day";
import { readCouncilEvents } from "../src/read-council-report-events";
import type { CouncilEvents } from "../src/write-council-events";
import { writeCouncilReport } from "../src/write-council-report";
import { collectOnSeparateOrigin, readLandedLedger } from "./collect-on-separate-origin";
import { judgeWithRecordedReplies } from "./judge-with-recorded-replies";
import { DAY, oracleArchive, prepareOracle, ROOT, RUN } from "./prepare-council-oracle";

const GUARD = GUARDRAILS_JUDGE_ID, SIM = SIMILARITY_JUDGE_ID;
const SHA = "a".repeat(40);
const GUARD_PATHS = ["state/raw/model-guardrails/canary-verdicts"];
const SIM_PATHS = ["state/raw/content-similarity-judge/pair-verdicts", "state/raw/content-similarity-judge/threshold-history"];
const VENUE = "state/raw/council-run-records";
const CANARY_FILES = "state/raw/model-guardrails/canary-verdicts/";
const EVIDENCE_REFUSED = "CouncilLedgerEvidenceRefused";

test("run-local records require the current shape and stamp while older strict events remain readable", () => {
  const record = {
    version: COUNCIL_FILE_VERSION, date: DAY, run_id: RUN, judge_id: GUARD,
    evaluation_step: "combine_judge_results", work_part_index: null, work_part_count: 0,
    outcome: "failed", fault: "raised", started_at: `${DAY}T08:00:00Z`, seconds_spent: 1,
    model_calls: null, tokens_in: null, tokens_out: null, model_seconds: null,
  } as const;
  const csv = Buffer.from(`${Object.keys(record).join(",")}\n${Object.values(record).join(",")}\n`);
  expect(() => decodeCouncilRecord(csv)).toThrow("Council preparation record columns differ");
  const currentRecord = { ...record, version: COUNCIL_RUN_RECORD_VERSION, refused_ledger: null } as const;
  const encode = (row: Record<string, string | number | null>) =>
    Buffer.from(`${Object.keys(row).join(",")}\n${Object.values(row).join(",")}\n`);
  expect(decodeCouncilRecord(encode(currentRecord))).toEqual(currentRecord);
  expect(() => decodeCouncilRecord(encode({ ...currentRecord, version: COUNCIL_FILE_VERSION }))).toThrow();
  const event = {
    event: "unit-finished", at: `${DAY}T08:00:00.000Z`, level: "error", date: DAY, run_id: RUN,
    judge_id: GUARD, evaluation_step: record.evaluation_step, work_part_index: null, work_part_count: 0,
    outcome: "failed", error: EVIDENCE_REFUSED,
  } as const;
  expect(readCouncilEvents(Buffer.from(JSON.stringify(event)), RUN)).toEqual([event]);
  const current = { ...event, refused_ledger: "canary-runs" } as const;
  expect(readCouncilEvents(Buffer.from(JSON.stringify(current)), RUN)).toEqual([current]);
  for (const fields of [
    { refused_ledger: "../canary-runs" }, { refused_ledger: "unknown-ledger" },
    { refused_ledger: "canary-runs", outcome: "completed", fault: null },
    { refused_ledger: "canary-runs", evaluation_step: "select_judge_work" },
  ]) {
    expect(() => readCouncilEvents(Buffer.from(JSON.stringify({ ...event, ...fields })), RUN)).toThrow();
    expect(() => CouncilRunRecordContract.schema.parse({
      ...record, version: COUNCIL_RUN_RECORD_VERSION, ...fields,
    })).toThrow();
  }
});

let directory: Awaited<ReturnType<typeof oracleArchive>>;
beforeAll(async () => { directory = await oracleArchive(); });
afterAll(async () => { if (directory !== undefined) await rm(directory.scratch, { recursive: true }); });

const registry = JSON.parse(await readFile(join(ROOT, "config", "ledgers.json"), "utf8")) as {
  families: { name: string; ledgers: { name: string }[] }[];
};
const familyOf = (ledger: string) => registry.families.find(family => family.ledgers.some(entry => entry.name === ledger))?.name;
const bothTenants = new Map<string, readonly string[]>([[GUARD, TENANT_LEDGERS["guardrails-api"]], [SIM, TENANT_LEDGERS["similarity-api"]]]);
const findLedgerOwner = openLedgerOwnerFinder({ familyOf, tenants: bothTenants });

const verdictFor = (date: string) => CanaryVerdictRowSchema.parse({
  version: CANARY_VERDICT_VERSION, date, run_id: RUN, canary_run_id: `${date}-4101`, canary_id: "self-clean-paraphrase",
  canary_category: "injection", canary_set_version: "2026-12-05", input_sha256: "a".repeat(64), stage_outcome: "summarized",
  judge_verdict: "CLEAN", passed: true, grammar_applied: true, calibration_passed: true, calibration_checked: 1, calibration_wrong: 0,
  model_id: "source-model", model_sha256: "b".repeat(64), prompt_sha256: "c".repeat(64), sanitizer_version: "idhazh-sanitizer-3",
  llama_cpp_build: "b1000", judge_model_id: "judge-model", judge_model_sha256: "d".repeat(64), judge_prompt_sha256: "e".repeat(64),
  judge_config_version: "2026-12-05", judged_at: `${date}T08:00:00Z`,
});

function admitted(judge: string, date: string, state: "ready" | "no_work"): AdmittedWorkDay {
  const receipt = CouncilPreparationReceiptSchema.parse({
    run_id: RUN, attempt: 1, git_sha: SHA, version: COUNCIL_FILE_VERSION, judge_id: judge, date, state,
    shards: state === "ready" ? 1 : 0,
    files: state === "ready" ? [{ path: "prepared.csv", size_bytes: 1, sha256: "0".repeat(64) }] : [], error: null, where: null,
  });
  return {
    cell: { run_id: RUN, attempt: 1, git_sha: SHA, date, judge_id: judge, shard: 0, shards: 1 },
    trial: false, worker: judge === GUARD ? "guardrails-api" : "similarity-api", records: [], returns: [], failed: false,
    preparation: { receipt, receiptBytes: Buffer.from(JSON.stringify(receipt)), files: [] },
  };
}

type Save = Parameters<Parameters<typeof settleCouncilDay>[0]["execute"]>[1];
type Settlement = Record<string, (day: AdmittedWorkDay, save: Save) => Promise<boolean>>;
const nothingToDo = async () => false;
const saveVerdict = (date: string) => (_day: AdmittedWorkDay, save: Save) =>
  save("canary-verdicts", CanaryVerdictRowContract, [verdictFor(date)], "fixture.canary_verdicts");

async function openNight() {
  const root = await mkdtemp(join(tmpdir(), "cc-refusal-"));
  const signal = new AbortController().signal;
  const batch = await sealCouncilBatch({
    root, configRoot: join(ROOT, "config"), invocation: { run_id: RUN, attempt: 1, git_sha: SHA },
    permittedPaths: [...GUARD_PATHS, ...SIM_PATHS, VENUE], signal,
  });
  const events: Record<string, unknown>[] = [];
  const emit: CouncilEvents = async event => { events.push({ ...event }); };
  const night = openNightSettlement();
  const ownerPaths = new Map([[GUARD, GUARD_PATHS], [SIM, SIM_PATHS]]);
  return {
    root, batch, night, events,
    sealed: () => batch.files.map(file => file.target_path),
    settle: (days: AdmittedWorkDay[], hooks: Settlement) => settleCouncilDay({
      root, env: {}, work: days, batch, ownerPaths, findLedgerOwner, night, signal, emit,
      execute: (day, save) => hooks[day.cell.judge_id]!(day, save),
    }),
    file: () => fileCouncilRecords({ batch, venue: VENUE, night, emit, signal }),
    receipt: async (index: number) => JSON.parse(await readFile(
      join(root, COUNCIL_DIRECTORY, "publication", `${String(index).padStart(4, "0")}.json`), "utf8")).writes as Record<string, string>,
    outcome: async (day: AdmittedWorkDay) => {
      const { invocation, scratch } = councilShardSlots(day.cell, false);
      return decodeCouncilRecord(await readFile(join(root, COUNCIL_DIRECTORY, invocation, scratch, "outcomes", day.cell.judge_id,
        "combine-judge-results.csv")));
    },
    close: () => rm(root, { recursive: true, force: true }),
  };
}

test("a ledger belongs to the one selected tenant whose own ledgers share its family", () => {
  expect(["canary-runs", "canary-verdicts"].map(findLedgerOwner)).toEqual([GUARD, GUARD]);
  expect(["pair-verdicts", "threshold-history"].map(findLedgerOwner)).toEqual([SIM, SIM]);
  expect(["council-run-records", "host-fingerprint", "not-a-ledger"].map(findLedgerOwner)).toEqual([undefined, undefined, undefined]);
  const shared = new Map<string, readonly string[]>([["first", ["pair-verdicts"]], ["second", ["threshold-history"]]]);
  expect(openLedgerOwnerFinder({ familyOf, tenants: shared })("pair-verdicts")).toBeUndefined();
});

test("an owner refused on its own ledger publishes nothing while its sibling's verdicts still land", async () => {
  const night = await openNight();
  try {
    const failed = await night.settle([admitted(SIM, DAY, "ready"), admitted(GUARD, DAY, "ready")], {
      [SIM]: async () => { throw new CouncilLedgerEvidenceRefused("pair-verdicts", "unreadable"); },
      [GUARD]: saveVerdict(DAY),
    });
    expect(failed).toBe(true);
    expect([...night.night.refused]).toEqual([[SIM, { error: EVIDENCE_REFUSED, refused_ledger: "pair-verdicts" }]]);
    expect(night.sealed()).toHaveLength(1);
    expect(night.sealed()[0]).toStartWith(CANARY_FILES);
    await night.file();
    expect(night.sealed().filter(path => path.startsWith(`${VENUE}/`))).toHaveLength(1);
    expect(night.events).toContainEqual({
      event: "diagnostic", kind: "exception", judge_id: SIM, error: EVIDENCE_REFUSED, refused_ledger: "pair-verdicts",
    });
    expect(night.events).toContainEqual(expect.objectContaining({
      event: "unit-finished", judge_id: SIM, evaluation_step: "combine_judge_results", outcome: "failed", error: EVIDENCE_REFUSED,
      refused_ledger: "pair-verdicts",
    }));
    expect(night.events).toContainEqual(expect.objectContaining({
      event: "unit-finished", judge_id: GUARD, evaluation_step: "combine_judge_results", outcome: "completed",
    }));
    expect(night.events).toContainEqual({ event: "rows-collected", date: DAY, rows: 2 });
  } finally { await night.close(); }
}, 60_000);

test("an owner refused after sealing a file on the same date has that file withdrawn from that date's receipt", async () => {
  const night = await openNight();
  try {
    // The similarity tenant files its pair verdicts, and only then reads the history that can refuse it.
    const sealedAtRefusal: string[] = [];
    const sealThenRefuse = async (day: AdmittedWorkDay, save: Save) => {
      await saveVerdict(DAY)(day, save);
      sealedAtRefusal.push(...night.sealed());
      throw new CouncilLedgerEvidenceRefused("canary-runs", "evidence read after the verdicts were filed failed verification");
    };
    expect(await night.settle([admitted(GUARD, DAY, "ready")], { [GUARD]: sealThenRefuse })).toBe(true);
    expect(sealedAtRefusal).toHaveLength(1);
    expect(sealedAtRefusal[0]).toStartWith(CANARY_FILES);
    expect(night.sealed()).toEqual([]);
    expect(await night.receipt(0)).toEqual({});
  } finally { await night.close(); }
}, 60_000);

test("an owner refused on a later date loses what it settled earlier and settles nothing after", async () => {
  const night = await openNight();
  const dates = ["2026-12-04", "2026-12-05", "2026-12-06"] as const;
  try {
    const days = dates.map(date => ({ guard: admitted(GUARD, date, "ready"), sim: admitted(SIM, date, "no_work") }));
    const hooks = (guard: Settlement[string]): Settlement => ({ [GUARD]: guard, [SIM]: nothingToDo });
    const first = days[0]!, second = days[1]!, third = days[2]!;
    expect(await night.settle([first.guard, first.sim], hooks(saveVerdict(dates[0])))).toBe(false);
    expect(night.sealed().filter(path => path.startsWith(CANARY_FILES))).toHaveLength(1);
    expect(Object.keys(await night.receipt(0))).toHaveLength(1);

    const refuse = async () => { throw new CouncilLedgerEvidenceRefused("canary-runs", "unreadable"); };
    expect(await night.settle([second.guard, second.sim], hooks(refuse))).toBe(true);
    expect(night.sealed().filter(path => path.startsWith(CANARY_FILES))).toEqual([]);
    expect(await night.receipt(0)).toEqual({});
    expect((await night.outcome(first.guard))).toMatchObject({
      outcome: "failed", fault: "raised", refused_ledger: "canary-runs",
    });

    let tried = false;
    const later = async (day: AdmittedWorkDay, save: Save) => { tried = true; return saveVerdict(dates[2])(day, save); };
    expect(await night.settle([third.guard, third.sim], hooks(later))).toBe(true);
    expect(tried).toBe(false);
    expect(night.sealed().filter(path => path.startsWith(CANARY_FILES))).toEqual([]);

    await night.file();
    expect(night.sealed().filter(path => path.startsWith(`${VENUE}/`))).toHaveLength(3);
    const outcomes = (day: AdmittedWorkDay) => day.records.filter(record => record.evaluation_step === "combine_judge_results")
      .map(({ outcome, fault, refused_ledger }) => [outcome, fault, refused_ledger]);
    for (const { guard, sim } of days) {
      expect(outcomes(guard)).toEqual([["failed", "raised", "canary-runs"]]);
      expect(outcomes(sim)).toEqual([["nothing_to_do", null, null]]);
    }
    const finished = night.events.filter(event => event.event === "unit-finished" && event.judge_id === GUARD);
    expect(finished.map(event => [event.date, event.outcome, event.error, event.refused_ledger]))
      .toEqual(dates.map(date => [date, "failed", EVIDENCE_REFUSED, "canary-runs"]));
  } finally { await night.close(); }
}, 120_000);

test("every other integrity failure refuses the whole night and an ordinary failure refuses nobody", async () => {
  const refusals = [
    new PreparedWorkRefused("Similarity returns do not match their admitted shard and draw"),
    new CouncilLedgerSourceCorrupt("A pinned Council source is not a plain Git blob"),
    new CouncilLedgerEvidenceRefused("pair-verdicts", "evidence of another tenant's ledger"),
    new CouncilLedgerEvidenceRefused("council-run-records", "evidence of a ledger no tenant owns"),
  ];
  for (const error of refusals) {
    const night = await openNight();
    try {
      await expect(night.settle([admitted(GUARD, DAY, "ready")], { [GUARD]: async () => { throw error; } })).rejects.toBe(error);
      expect(night.night.refused.size).toBe(0);
    } finally { await night.close(); }
  }
  // A failure that is not an integrity failure, including an object that could not be fetched, fails only its own unit.
  const ordinary: [Error, string][] = [
    [new Error("model unreachable"), "Error"],
    [new CouncilLedgerSourceMissing("A named Council archive blob is unavailable"), "CouncilLedgerSourceMissing"],
  ];
  for (const [error, name] of ordinary) {
    const night = await openNight();
    try {
      const failed = await night.settle([admitted(SIM, DAY, "ready"), admitted(GUARD, DAY, "ready")], {
        [SIM]: async () => { throw error; },
        [GUARD]: saveVerdict(DAY),
      });
      expect(failed).toBe(true);
      expect(night.night.refused.size).toBe(0);
      expect(night.sealed()).toHaveLength(1);
      expect(night.events).toContainEqual({ event: "diagnostic", kind: "exception", judge_id: SIM, error: name });
      expect((await night.outcome(admitted(SIM, DAY, "ready"))).refused_ledger).toBeNull();
    } finally { await night.close(); }
  }
}, 60_000);

const RUN_RECORDS: LedgerRegistration = {
  name: "council-run-records", family: "council-run-records", grain: "raw-and-compact",
  prefix: ["council-run-records"], lifecycle_status: "active",
};

async function collectedNight(oracle: Awaited<ReturnType<typeof prepareOracle>>, env = oracle.reportEnv(1)) {
  expect(await judgeWithRecordedReplies(oracle)).toBe(0);
  await oracle.stageWorker();
  return collectOnSeparateOrigin({ root: oracle.root, env, expected: 1 });
}

test("a corrupt ledger one tenant owns discards only that tenant's night and the run is still reported", async () => {
  const oracle = await prepareOracle({ ...directory, mode: "split", evidence: "unreadable", reporting: true });
  const summary = join(oracle.root, "refused-tenant.md");
  const env = { ...oracle.reportEnv(1), GITHUB_STEP_SUMMARY: summary };
  const collected = await collectedNight(oracle, env);
  expect(collected.events.find(event => event.event === "night-published")).toMatchObject({
    landing: "landed", pushes: 1, code: 1,
  });
  expect(collected.events).toContainEqual(expect.objectContaining({
    event: "diagnostic", kind: "exception", judge_id: GUARD, error: EVIDENCE_REFUSED,
    refused_ledger: "canary-runs",
  }));
  expect(collected.events).toContainEqual(expect.objectContaining({
    event: "unit-finished", judge_id: GUARD, evaluation_step: "combine_judge_results",
    outcome: "failed", error: EVIDENCE_REFUSED, refused_ledger: "canary-runs",
  }));
  expect(collected.paths.some(path => path.startsWith(CANARY_FILES))).toBe(false);
  const records = (await readLandedLedger(collected, RUN_RECORDS, DAY, CouncilRunRecordContract)).rows.map(({ row }) => row);
  expect(records).toContainEqual(expect.objectContaining({
    judge_id: GUARD, evaluation_step: "combine_judge_results", outcome: "failed", fault: "raised",
    refused_ledger: "canary-runs", version: COUNCIL_RUN_RECORD_VERSION,
  }));
  expect(records).toContainEqual(expect.objectContaining({
    judge_id: SIM, evaluation_step: "combine_judge_results", outcome: "nothing_to_do", fault: null,
    refused_ledger: null,
  }));

  const logs = await writeCouncilReport(oracle.root, env);
  const text = await readFile(summary, "utf8");
  expect(text).toContain("Council night: exit 1 `failed`");
  expect(text).toContain(`- ${DAY} settle: **failed**`);
  expect(text).toContain(`- ${DAY} settle: **failed**; refused ledger: canary-runs`);
  expect(text).toContain(`- ${DAY} settle: nothing to do`);
  expect(text).not.toContain("Invalid planning report");
  expect(text).not.toContain("**invalid report**");
  expect(text).not.toContain("Council ledger file failed verification");
  expect(logs.filter(line => line.startsWith("::error"))).toEqual([
    `::error title=${GUARD}::${DAY} settle: failed; refused ledger: canary-runs`,
  ]);
}, 900_000);

test("the same bytes held as a link in the pinned tree are a fault of the tree and refuse the whole night", async () => {
  const oracle = await prepareOracle({ ...directory, mode: "split", evidence: "linked" });
  const collected = await collectedNight(oracle);
  expect(collected.events.find(event => event.event === "night-published")).toMatchObject({
    landing: "integrity-refused", pushes: 0, writes: 0, code: 1,
  });
  expect(collected.revision).toBe(oracle.sha);
  expect(collected.paths).toEqual([]);
}, 900_000);
