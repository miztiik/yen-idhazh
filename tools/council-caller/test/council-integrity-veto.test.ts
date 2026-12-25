/** Prove a shard refusal stops file-only publication without changing ordinary partial settlement. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createGuardrailsApp } from "@idhazh/model-guardrails/app";
import { JUDGE_PREPARED_CANARY_SHARD_PATH } from "@idhazh/model-guardrails/paths";
import { PreparedJudgeStartupSchema } from "@idhazh/model-guardrails/prepared-contracts";
import { prepareCanaryJudge } from "@idhazh/model-guardrails/prepared-judge";
import { councilShardSlots, readPreparedCanaryShard } from "@idhazh/model-guardrails/prepared-files";
import { COUNCIL_DIRECTORY, councilHostUptimeMs, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { collectorEventFile, reportSlots } from "../src/council-report-slots";
import { loadCouncilCell } from "../src/load-council-cell";
import { readCouncilEvents } from "../src/read-council-report-events";
import { readDeliveredCouncilReadyReceipt } from "../src/council-integrity-admission";
import {
  CouncilIntegrityMismatch, councilIntegrityDiagnostic, councilIntegrityReceiptSlot, writeCouncilIntegrityRefusal,
} from "../src/council-integrity-refusal";
import { findCouncilIntegrityRefusal } from "../src/council-integrity-veto";
import { requireCouncilPlannerDownload } from "../src/locate-council-downloads";
import { readJudgeReply } from "../src/request-guardrails-worker";
import { appendShardEvents, exportPreparedShard, utcStamp } from "../src/write-council-shard-bundle";
import { command, DAY, git, prepareOracle, ROOT, RUN } from "./prepare-council-oracle";
import { recordedGuardrails, replayGuardrailsReplies } from "./replay-guardrails-replies";
import { collectOnSeparateOrigin } from "./collect-on-separate-origin";

const scratch = join(ROOT, "backend", "var", `integrity-oracle-${randomUUID()}`);
const archive = join(scratch, "program.tar");
const cli = join(ROOT, "tools", "council-caller", "src", "council-integrity-veto.ts");
beforeAll(async () => {
  await mkdir(scratch, { recursive: true });
  git(ROOT, "archive", "--format=tar", "-o", archive, "HEAD", "backend/idhazh", "backend/utilities", "config");
});
afterAll(async () => { await rm(scratch, { recursive: true, force: true }); });

test("a witnessed byte mismatch vetoes, while an ordinary refusal preserves a verified sibling", async () => {
  const oracle = await prepareOracle({ scratch, archive, mode: "active", shards: 2, reporting: false });
  const { root, origin, sha, trial } = oracle;
  const sibling = oracle.cellFor(1);
  oracle.verify(sibling);
  const recording = await recordedGuardrails();
  const replay = replayGuardrailsReplies(recording);
  const { model, budgetMs, selection: selected } = await loadCouncilCell(root, oracle.workerEnv(sibling));
  if (model === null) throw new Error("The verified sibling needs an observed model");
  const checked = await readPreparedCanaryShard(root, sibling, trial);
  const { receiptSha256 } = checked;
  const startup = PreparedJudgeStartupSchema.parse({
    identity: { ...sibling, preparation_sha256: receiptSha256 }, trial,
    model: { ...model.selected, weights_sha256: model.observation.files[0].content_id.digest },
    deadline_uptime_ms: councilHostUptimeMs() + budgetMs,
  });
  const signal = new AbortController().signal;
  const timing = { started: performance.now(), startedAt: utcStamp() };
  const app = createGuardrailsApp({
    config: oracle.config,
    prepared: await prepareCanaryJudge({ root, startup, canaries: oracle.config.knownCanaries, complete: replay.complete }),
  });
  try {
    const response = await app.fetch(new Request(`http://127.0.0.1${JUDGE_PREPARED_CANARY_SHARD_PATH}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(startup.identity), signal,
    }), { disableIdleTimeout() {} });
    const result = await readJudgeReply(response, startup.identity);
    const { code } = await exportPreparedShard({ root, startup, result, timing, signal, checked });
    expect(code).toBe(0);
    await appendShardEvents({ root, cell: sibling, code, outcome: result.outcome, signal });
  } finally {
    await app.close();
  }
  expect(replay.count).toBe(recording.exchanges.length);
  await oracle.stageWorker(sibling);

  const cell = oracle.cellFor(0);
  oracle.verify(cell);
  const slots = councilShardSlots(cell, trial);
  const admissionBytes = await readFile(join(root, slots.bundle, slots.event));
  const planner = await requireCouncilPlannerDownload(root, selected);
  const { receipt, preparedBytes } = await readDeliveredCouncilReadyReceipt(root, planner, cell, trial);
  const selection = join(root, COUNCIL_DIRECTORY, slots.invocation, slots.selection);
  const bytes = await readFile(selection);
  bytes[0] = bytes[0]! ^ 1;
  await writeFile(selection, bytes);
  await expect(readPreparedCanaryShard(root, cell, trial)).rejects.toThrow("Ready bytes differ from their receipt");
  const { sha256, size_bytes } = receipt.files[0]!;
  const { evidence } = new CouncilIntegrityMismatch({
    cause: "prepared-input-bytes", expected: { sha256, size_bytes }, observed: measureBytes(await readFile(selection)),
  });
  const proof = { root, cell, trial, preparationSha256: preparedBytes.sha256, evidence };
  await appendShardEvents({ root, cell, code: 2, error: councilIntegrityDiagnostic(proof) });
  await writeCouncilIntegrityRefusal(proof);
  await oracle.stageWorker(cell);

  const writer = { job: "judge", tenant: cell.judge_id, date: cell.date, shard: cell.shard, shards: cell.shards, runs_model: true } as const;
  const downloads = join(root, COUNCIL_DIRECTORY, "incoming");
  const shard = join(downloads, reportSlots(writer).artifact!);
  const refusal = join(shard, councilIntegrityReceiptSlot(cell));
  const events = join(shard, slots.event);
  const receiptBytes = await readFile(refusal);
  const eventBytes = await readFile(events);
  expect(await Bun.file(join(shard, reportSlots(writer).seal)).exists()).toBe(false);
  const env = {
    ...oracle.reportEnv(1, "failure"), COUNCIL_EVENT_FILE: collectorEventFile,
    COUNCIL_RETAIN_REPORT_EVIDENCE: "false", IDHAZH_MACHINE_APIS_READY: "false",
  };

  expect((await findCouncilIntegrityRefusal(root, env))?.refusal.evidence).toEqual(evidence);
  const veto = command(root, env, ["bun", "run", "--no-install", cli], 1);
  expect(git(root, "--git-dir", origin, "rev-parse", "refs/heads/main")).toBe(sha);
  expect(readCouncilEvents(await readFile(join(root, collectorEventFile)), RUN)).toMatchObject([
    { event: "night-published", dates: [DAY], code: 1, landing: "integrity-refused", pushes: 0, writes: 0 },
    { event: "program-finished", program: "publish", code: 1 },
  ]);
  expect(veto.stderr).not.toContain(evidence.observed.sha256);
  expect(await readFile(refusal)).toEqual(receiptBytes);
  expect(await readFile(events)).toEqual(eventBytes);
  const refused = await collectOnSeparateOrigin({ root, env, expected: 1 });
  expect(refused.revision).toBe(sha);
  expect(refused.paths).toEqual([]);
  expect(refused.events.find(event => event.event === "night-published")).toMatchObject({
    landing: "integrity-refused", pushes: 0, writes: 0, code: 1,
  });

  const matrix = JSON.parse(oracle.matrix);
  expect(await findCouncilIntegrityRefusal(root, {
    ...env, COUNCIL_MATRIX: JSON.stringify(matrix.filter((item: { shard: number }) => item.shard !== cell.shard)),
  })).toBeUndefined();
  expect(await findCouncilIntegrityRefusal(root, {
    ...env, GITHUB_RUN_ATTEMPT: "2", COUNCIL_SELECTION: JSON.stringify({ ...JSON.parse(env.COUNCIL_SELECTION), attempt: 2 }),
  })).toBeUndefined();
  const plannerReceipt = join(downloads, `council-selection-${DAY}`, slots.invocation, slots.receipt);
  const flatReceipt = join(downloads, slots.invocation, slots.receipt);
  await mkdir(dirname(flatReceipt), { recursive: true });
  await cp(plannerReceipt, flatReceipt);
  expect(await findCouncilIntegrityRefusal(root, env)).toBeUndefined();
  await rm(flatReceipt);
  const originalPlannerReceipt = await readFile(plannerReceipt);
  await writeFile(plannerReceipt, Buffer.concat([originalPlannerReceipt, Buffer.from("\n")]));
  expect(await findCouncilIntegrityRefusal(root, env)).toBeUndefined();
  await writeFile(plannerReceipt, originalPlannerReceipt);
  const document = JSON.parse(receiptBytes.toString());
  await writeFile(refusal, JSON.stringify({
    ...document, evidence: { ...evidence, observed: measureBytes(Buffer.from("other bytes")) },
  }));
  expect(await findCouncilIntegrityRefusal(root, env)).toBeUndefined();
  await writeFile(refusal, receiptBytes);

  await rm(refusal);
  expect(await findCouncilIntegrityRefusal(root, env)).toBeUndefined();

  // Keep the same planner and verified sibling. Even the stale proof cannot make an ordinary failure a veto.
  await writeFile(join(root, slots.bundle, slots.event), admissionBytes);
  await appendShardEvents({ root, cell, code: 2, error: "PreparedWorkRefused" });
  await oracle.stageWorker(cell);
  expect(await readFile(refusal)).toEqual(receiptBytes);
  command(root, env, ["bun", "run", "--no-install", cli]);
  const partial = await collectOnSeparateOrigin({ root, env, expected: 1 });
  expect(partial.revision).not.toBe(sha);
  expect(partial.events.find(event => event.event === "night-published")).toMatchObject({ landing: "landed", pushes: 1, code: 1 });
  expect(partial.paths.some(path => path.startsWith("state/raw/model-guardrails/canary-verdicts/"))).toBe(true);
});
