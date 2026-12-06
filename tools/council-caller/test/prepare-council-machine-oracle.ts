/** Drive the real machine commands in-process and retain the judge task's original evidence for settlement. */
import { expect } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import {
  CurrentTaskPerformanceRowSchema, HOST_FINGERPRINT_PRODUCER, TASK_PERFORMANCE_VERSION,
} from "@idhazh/common-contracts";
import { FINGERPRINT_PATH } from "@idhazh/host-fingerprints/api";
import { FingerprintResponseSchema } from "@idhazh/host-fingerprints/response";
import { createMachineApp, loadMachineApiInputs } from "@idhazh/host-probes/machine-app";
import { verifyPrivateRawFile } from "@idhazh/ledger-file-writer";
import type { PreparedJudgeResult, PreparedJudgeStartup } from "@idhazh/model-guardrails/prepared-contracts";
import { councilDestination, councilShardSlots, measureBytes } from "@idhazh/model-guardrails/prepared-files";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { measureCouncilJudge } from "../src/record-council-judge-task";

export async function withMachineOracle(input: {
  root: string; startup: PreparedJudgeStartup; signal: AbortSignal; judge: () => Promise<PreparedJudgeResult>;
}) {
  const { root, startup, signal, judge } = input;
  const { identity: cell, trial } = startup;
  const { bundle, invocation } = councilShardSlots(cell, trial);
  const store = trial ? `${bundle}/${invocation}` : bundle;
  const { date, git_sha, run_id, attempt, shard } = cell;
  const stateRoot = "backend/var/machine-task-oracle/state";
  const scope = { run_id, attempt, shard, git_sha, pipeline_name: "council" };
  const nativeInputs = await loadMachineApiInputs(root, stateRoot, undefined, {
    ...scope, accounting_days: [date], runner_job: "judge",
  }, true);
  nativeInputs.fingerprint.settings.observability.host_fingerprint_placement_enabled = false;
  nativeInputs.fingerprint.settings.observability.host_fingerprint_bandwidth_jobs = [];
  const machine = createMachineApp(nativeInputs);
  const origin = apiOrigin(await loadHonoSettings(root, "machine"));
  const writer = { ...scope, job: "judge", task_name: `judge-${cell.judge_id}`, producer: HOST_FINGERPRINT_PRODUCER };
  const receipt = (ledger: string) => `${store}/machine-receipts/${date}/council-${writer.task_name}-${shard}-${ledger}.json`;
  try {
    const response = await machine.fetch(new Request(new URL(FINGERPRINT_PATH, origin), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date, writer }),
    }));
    const fingerprint = FingerprintResponseSchema.parse(await response.json());
    const [opening] = fingerprint.files;
    if (fingerprint.status !== "written" || opening === undefined) {
      throw new Error("Actual machine handler did not record host fingerprint");
    }
    const openingPath = `state/${opening.path}`;
    const openingBytes = await readFile(`${root}/${stateRoot}/${opening.path}`);
    await writeFile(await councilDestination(root, `${store}/${openingPath}`), openingBytes);
    await writeFile(await councilDestination(root, receipt("host-fingerprint")), JSON.stringify({
      version: "2026-10-09", identity: writer, writes: { [openingPath]: measureBytes(openingBytes).sha256 },
    }));

    const targets: unknown[] = [];
    const result = await measureCouncilJudge({
      root, startup, signal, pid: process.pid, execute: judge,
      env: {
        IDHAZH_MACHINE_API_ORIGIN: origin,
        IDHAZH_MACHINE_API_STATE_ROOT: stateRoot,
        IDHAZH_MACHINE_API_TIMEOUT_MS: "30000",
        IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES: "1000000",
      },
      send: async req => {
        if (new URL(req.url).pathname.endsWith("/start-task-profile")) targets.push((await req.clone().json()).target);
        return machine.fetch(req);
      },
    });
    const terminalReceipt = await Bun.file(`${root}/${receipt("task-performance")}`).json();
    expect(terminalReceipt.identity).toMatchObject({ ...scope, job: null, task_name: writer.task_name });
    const [path, digest] = Object.entries(terminalReceipt.writes)[0]!;
    const bytes = await readFile(`${root}/${store}/${path}`);
    expect(digest).toBe(measureBytes(bytes).sha256);
    const id = path.split("/").at(-1)!.replace(/\.parquet$/, "");
    const verified = await verifyPrivateRawFile(bytes, id, {
      name: "task-performance", family: "task-performance", grain: "raw-and-compact",
      prefix: ["task-performance"], lifecycle_status: "active",
    }, date, { schema: CurrentTaskPerformanceRowSchema, schemaVersion: TASK_PERFORMANCE_VERSION });
    expect(verified.rows[0]?.row).toMatchObject({
      task_kind: "judge", subject_id: cell.judge_id, outcome: "success",
      host_unit_id: opening.unit_id, model_calls: result.model_calls, tokens_in: result.tokens_in, tokens_out: result.tokens_out,
    });
    if (process.platform === "linux") expect(targets).toEqual([{ pid: process.pid, start_ticks: expect.stringMatching(/^\d+$/) }]);
    return result;
  } finally { await machine.close(); }
}
