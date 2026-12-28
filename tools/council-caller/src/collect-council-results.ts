/** Settle the current Council invocation and deliver its verified production files once. */
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { loadSimilaritySettlement } from "@idhazh/content-similarity-judge/settle";
import { CouncilLedgerSourceCorrupt } from "@idhazh/ledger-file-writer";
import { settleCouncilGuardrails } from "@idhazh/model-guardrails/settlement";
import { measureBytes, PreparedWorkRefused } from "@idhazh/serve-pipeline-apis/council-files";
import { admitCouncilArtifacts } from "./admit-council-artifacts";
import { councilMachineAdmission } from "./admit-council-machine";
import { findCouncilIntegrityRefusal } from "./council-integrity-veto";
import { councilInvocation, readCouncilSelection, selectedDates } from "./council-invocation";
import { collectorEventFile } from "./council-report-slots";
import { deliverCouncilBatch } from "./deliver-council-batch";
import type { CouncilLanding } from "./deliver-council-batch";
import { fileCouncilRecords } from "./file-council-records";
import { findNoLedgerOwner } from "./find-ledger-owner";
import { loadSelectedTenants } from "./prepare-council-work";
import { openPinnedCouncilLedger } from "./read-pinned-council-ledger";
import { sealCouncilBatch } from "./seal-council-delivery";
import { openNightSettlement, settleCouncilDay } from "./settle-council-day";
import { councilEvents, councilExit, errorName } from "./write-council-events";
import type { CouncilEvents, CouncilLocalExit } from "./write-council-events";

const JobResult = z.enum(["success", "failure", "cancelled", "skipped"]);

export async function collectCouncilResults(input: {
  root: string; env: NodeJS.ProcessEnv; signal: AbortSignal; emit: CouncilEvents;
}): Promise<CouncilLocalExit> {
  const { root, env, signal, emit } = input;
  const configRoot = join(root, "config");
  const { invocation, selection, planning, units, hosts, venuePaths, recordPath, findLedgerOwner } = await (async () => {
    if (env.GITHUB_JOB !== "save_council_results"
      || (env.GITHUB_REF !== undefined && env.GITHUB_REF !== "refs/heads/main")) {
      throw new Error("Council collection must use the selected main invocation");
    }
    const planning = JobResult.parse(env.COUNCIL_PLANNING_RESULT);
    const units = JobResult.parse(env.COUNCIL_UNITS_RESULT);
    const invocation = councilInvocation(env);
    if (planning === "cancelled" || units === "cancelled" || signal.aborted) {
      const selected = env.COUNCIL_SELECTION ? readCouncilSelection(env, invocation) : undefined;
      return {
        invocation, selection: selected, planning, units, hosts: [], venuePaths: [], recordPath: undefined,
        findLedgerOwner: findNoLedgerOwner,
      };
    }
    if (!env.COUNCIL_SELECTION) throw new Error("Council planning did not supply an admitted selection");
    const selection = readCouncilSelection(env, invocation);
    if (env.COUNCIL_PLANNED_DATE && env.COUNCIL_PLANNED_DATE !== selection.anchor_date) {
      throw new Error("Council selection differs from the planning anchor date");
    }
    const tenants = await loadSelectedTenants(root, configRoot, selection, true);
    return { invocation, selection, planning, units, ...tenants };
  })();
  const dates = selection === undefined ? [] : selectedDates(selection);
  async function publishEvent(outcome: CouncilLanding, writes: number) {
    const { pushes, ...rest } = outcome;
    if (pushes === undefined) {
      await emit({ event: "publication-observation", run_id: invocation.run_id, dates, writes, ...rest });
    } else {
      await emit({ event: "night-published", run_id: invocation.run_id, dates, writes, pushes, ...rest });
    }
    return outcome.code;
  }
  if (planning === "cancelled" || units === "cancelled" || signal.aborted) {
    await emit({ event: "diagnostic", kind: "exception", error: "CouncilRunCancelled" }, "error");
    return publishEvent({ landing: "preparation-failure", code: 1, pushes: 0 }, 0);
  }
  if (selection === undefined) throw new Error("Council selection is missing");
  let failed = planning !== "success" || units === "failure" || !env.COUNCIL_MATRIX;
  if (!env.COUNCIL_MATRIX) {
    await emit({ event: "diagnostic", kind: "exception", error: "CouncilMatrixMissing" }, "error");
  }
  if (selection.judges.length === 0) return publishEvent({ landing: "no-changes", code: failed ? 1 : 0, pushes: 0 }, 0);
  if (recordPath === undefined) throw new Error("Council record ledger is not registered");
  let recordedBatch: Awaited<ReturnType<typeof sealCouncilBatch>> | undefined;
  try {
    const readLedger = await openPinnedCouncilLedger({ root, configRoot, commit: invocation.git_sha, signal });
    const machine = councilMachineAdmission(root, selection);
    const workers = new Map(hosts.map(host => [host.name, host.worker]));
    let admission: Awaited<ReturnType<typeof admitCouncilArtifacts>>;
    try {
      admission = await admitCouncilArtifacts({
        root, selection, matrix: env.COUNCIL_MATRIX ?? "", workers, extraMarkers: machine.extraMarkers, signal,
        veto: async downloads => {
          if (await findCouncilIntegrityRefusal(root, env, downloads) !== undefined) {
            throw new PreparedWorkRefused("Council worker refused a witnessed integrity failure");
          }
        },
      });
    } catch (cause) {
      throw new PreparedWorkRefused("Current Council artifacts could not be admitted", { cause });
    }
    const active = new Set(selection.judges.filter(judge => judge.status === "active").map(judge => judge.tenant));
    const permittedPaths = [...new Set([
      ...venuePaths, ...(active.size ? machine.taskScopes : []), ...hosts.filter(host => active.has(host.name)).flatMap(host => host.paths),
    ])];
    const batch = await sealCouncilBatch({ root, configRoot, invocation, permittedPaths, signal });
    recordedBatch = batch;
    const ownerPaths = new Map(hosts.map(host => [host.name, host.paths]));
    let settlement: ReturnType<typeof loadSimilaritySettlement> | undefined;
    async function includeMachine(files: () => Promise<Awaited<ReturnType<typeof machine.beforeSettlement>>>) {
      try {
        for (const file of await files()) await batch.addMachine(file);
      } catch (cause) {
        throw new PreparedWorkRefused("The original Council machine evidence could not be verified", { cause });
      }
    }
    await includeMachine(() => machine.beforeSettlement(admission));
    const night = openNightSettlement();
    for (const date of dates) {
      const dayFailed = await settleCouncilDay({
        root, env, work: admission.days.filter(work => work.cell.date === date), batch,
        ownerPaths, findLedgerOwner, night, emit, signal,
        execute: async (day, save) => {
          const { cell, trial, returns, preparation } = day;
          if (preparation === undefined || preparation.receipt.state === "failed") {
            throw new PreparedWorkRefused("Unadmitted preparation reached settlement");
          }
          const preparationHash = measureBytes(preparation.receiptBytes).sha256;
          if (day.worker === "guardrails-api") {
            await readLedger("canary-runs", [cell.date]);
            await readLedger("canary-verdicts", [cell.date]);
            if (preparation.receipt.state === "no_work") return false;
            return settleCouncilGuardrails({ root, cell, trial, preparationHash, shards: returns, save });
          }
          if (preparation.receipt.state === "no_work") return false;
          const similarity = await (settlement ??= loadSimilaritySettlement({ root, configRoot, readLedger }));
          const result = await similarity.settle({
            cell, trial, preparationHash, preparationReceiptBytes: preparation.receiptBytes,
            preparedFiles: new Map(preparation.files.map(file => [file.path, file.bytes])),
            shards: returns, save,
          });
          return result.outcome === "completed";
        },
      });
      failed ||= dayFailed;
    }
    await fileCouncilRecords({ batch, venue: recordPath, night, emit, signal });
    await includeMachine(machine.afterSettlement);
    signal.throwIfAborted();
    return publishEvent(await deliverCouncilBatch({ root, batch, permittedPaths, dates, failed, signal }), batch.files.length);
  } catch (cause) {
    await emit({ event: "diagnostic", kind: "exception", error: errorName(cause) }, "error");
    const integrity = cause instanceof PreparedWorkRefused || cause instanceof CouncilLedgerSourceCorrupt;
    return publishEvent({ landing: integrity && !signal.aborted ? "integrity-refused" : "preparation-failure", code: 1, pushes: 0 },
      recordedBatch?.files.length ?? 0);
  }
}

if (import.meta.main) {
  const env = process.env;
  const root = process.cwd();
  env.GIT_NO_LAZY_FETCH = "1";
  const cancellation = new AbortController();
  const stop = () => cancellation.abort(new Error("Council collection cancelled"));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  let logger = councilEvents(root, env.COUNCIL_EVENT_FILE === collectorEventFile ? collectorEventFile : undefined);
  const emit: CouncilEvents = async (event, level) => {
    try { await logger(event, level); }
    catch {
      writeLogLine("::warning title=Council reporting::The collector event file is unavailable");
      logger = councilEvents(root, undefined);
      await logger(event, level);
    }
  };
  let code: CouncilLocalExit = 2;
  try {
    code = await collectCouncilResults({ root, env, signal: cancellation.signal, emit });
  } catch (cause) {
    await emit({ event: "diagnostic", kind: "refusal", error: errorName(cause) }, "error");
  }
  await emit({ event: "program-finished", program: "publish", code, ...councilExit[code] }, code === 0 ? "info" : "error");
  if (env.GITHUB_OUTPUT) {
    try { await appendFile(env.GITHUB_OUTPUT, `exit_code=${code}\n`, "utf8"); }
    catch { writeLogLine("::warning title=Council reporting::Could not record the collector exit"); }
  }
  process.removeListener("SIGINT", stop);
  process.removeListener("SIGTERM", stop);
  process.exitCode = code;
}
