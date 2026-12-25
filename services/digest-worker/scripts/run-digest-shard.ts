/** Run one native digest Work command from its trusted launch file. */
import { parseArgs } from "node:util";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { TASK_PERFORMANCE_PRODUCER, verifyTaskPerformanceReceipt } from "@idhazh/task-performance/api";
import { createBoundServingClient, type ServingBinding } from "@idhazh/llama-serving/binding";
import { z } from "zod";
import { openDigestMachine } from "../src/open-digest-machine";
import { digestWorkTraceContext, readDigestWorkSelection } from "../src/read-digest-work-selection";
import { requireObservedDigestPlan, verifyDigestServingPlan } from "../src/admit-digest-serving";
import type { DigestServing } from "../src/read-digest-serving-model";
import { retainDigestPerformanceFile } from "../src/retain-digest-performance";
import { runDigestShard } from "../src/run-digest-shard";
import { resolveDigestPerformanceDirectory } from "../src/resolve-digest-performance-directory";
import { DigestPerformanceCompletedEventSchema, DigestWorkObservationSchema } from "../src/declare-digest-performance-event";
import { DigestShardLaunchSchema } from "./declare-digest-shard-launch";
import { retainWorkVisualAttempt } from "./retain-work-visual-attempts";

export async function runDigestShardCommand(path: string, signal: AbortSignal) {
  return runDigestShardLaunch(JSON.parse(await readFile(path, "utf8")) as unknown, signal);
}

export async function runDigestShardLaunch(value: unknown, signal: AbortSignal, admitted?: {
  client: DigestServing["client"]; binding: ServingBinding;
}) {
  const parsed = DigestShardLaunchSchema.parse(value);
  const performanceDirectory = await resolveDigestPerformanceDirectory(parsed.itemsDirectory, parsed.performanceDirectory);
  const warn = (stage: string) => writeEventLine({ event: "digest_performance_unavailable", stage });
  const retainVisual = parsed.visualAttemptStateRoot === undefined ? undefined : retainWorkVisualAttempt(performanceDirectory);
  const launch = {
    ...parsed, performanceDirectory,
    ...(retainVisual === undefined ? {} : {
      onVisualAttempt: async (file: Parameters<typeof retainVisual>[0]) => {
        try { await retainVisual(file); }
        catch { warn("visual_attempt_retention_failed"); }
      },
    }),
  };
  const selection = await readDigestWorkSelection({ ...launch, signal });
  if (launch.plan !== undefined) requireObservedDigestPlan(launch.plan);
  if (!selection.articles.some(article => article.worker_assignment === launch.shard)) {
    return runDigestShard({ ...launch, signal });
  }
  const serving = admitted ?? createBoundServingClient({
    root: launch.root, signal, context: digestWorkTraceContext(launch.plan),
  });
  if (launch.plan !== undefined) verifyDigestServingPlan(launch.plan, serving.binding);
  if (process.env.IDHAZH_MACHINE_API_ORIGIN === undefined) {
    warn("machine_listener_not_supplied");
    return runDigestShard({ ...launch, signal, serving });
  }
  let owned: Awaited<ReturnType<typeof openDigestMachine>>;
  try {
    owned = await openDigestMachine({
      ...launch, selection, env: process.env, signal, warn, modelPin: serving.binding.model_process,
    });
  } catch {
    warn("machine_listener_binding_failed");
    return runDigestShard({ ...launch, signal, serving });
  }
  const { machine, target, inventory, watch, stateRoot, outputRoot, completedFiles } = owned;
  let workObservation: z.infer<typeof DigestWorkObservationSchema> | undefined;
  const reportCompleted = () => writeEventLine(DigestPerformanceCompletedEventSchema.parse({
    event: "digest_performance_completed", source_root: "performance",
    completed_files: completedFiles, work_observation: workObservation ?? null,
  }));
  const report: NonNullable<Parameters<typeof runDigestShard>[0]["recording"]>["report"] = async result => {
    if (result.error !== undefined) {
      warn("work_recording_failed");
      return;
    }
    if (result.operations !== undefined) {
      for (const operation of result.operations) {
        if (operation.receipt?.status !== "written") {
          warn(`operation_${operation.taskName}_unavailable`);
          continue;
        }
        try {
          const recorded = operation.receipt;
          const writer = {
            run_id: machine.execution.run_id, attempt: machine.execution.attempt,
            pipeline_name: machine.execution.pipeline_name, task_name: operation.taskName,
            shard: machine.execution.shard, git_sha: machine.execution.git_sha,
          };
          const receipt = recorded.files[0];
          const retained = await retainDigestPerformanceFile({
            stateRoot: operation.reused ? outputRoot : stateRoot, outputRoot, receipt,
            verify: retainedRoot => verifyTaskPerformanceReceipt({
              outputRoot: retainedRoot, registryPath: join(launch.root, "config", "ledgers.json"),
              writer, row: recorded.row, receipt,
            }),
          });
          completedFiles.push({ ...retained, writer: { ...writer, job: null, producer: TASK_PERFORMANCE_PRODUCER },
            date: selection.date, shard: launch.writer.shard });
        } catch {
          warn(`operation_${operation.taskName}_retention_failed`);
        }
      }
      reportCompleted();
      return;
    }
    const observed = result.receipt;
    const recorded = result.reused ?? observed?.receipt;
    if (recorded === undefined) return;
    if (observed !== undefined && observed.issues.length > 0) warn("work_profile_incomplete");
    if (observed !== undefined && observed.profileStatus !== "started") warn(`work_profile_${observed.profileStatus}`);
    if (recorded.status !== "written") {
      warn(`work_recording_${recorded.status}`);
      return;
    }
    workObservation = {
      profile_status: result.reused === undefined ? observed!.profileStatus : "reused",
      row: recorded.row, profile_evidence: observed?.profileEvidence ?? null,
      issue_count: observed?.issues.length ?? 0,
    };
    const receipt = recorded.files[0];
    if (receipt === undefined) throw new Error("Machine recording omitted its completed file");
    const writer = {
      run_id: machine.execution.run_id, attempt: machine.execution.attempt,
      pipeline_name: machine.execution.pipeline_name, task_name: "work",
      shard: machine.execution.shard, git_sha: machine.execution.git_sha,
    };
    const row = recorded.row;
    const retained = await retainDigestPerformanceFile({
      stateRoot: result.reused === undefined ? stateRoot : outputRoot, outputRoot, receipt,
      verify: retainedRoot => verifyTaskPerformanceReceipt({
        outputRoot: retainedRoot, registryPath: join(launch.root, "config", "ledgers.json"),
        writer, row, receipt,
      }),
    });
    completedFiles.push({ ...retained, writer: { ...writer, job: null, producer: TASK_PERFORMANCE_PRODUCER },
      date: selection.date, shard: launch.writer.shard });
    reportCompleted();
  };
  try {
    const result = await runDigestShard({ ...launch, signal, serving, recording: { machine, target, inventory, watch, report } });
    return { ...result, performance_source_root: "performance", performance_completed_files: completedFiles,
      work_observation: workObservation ?? null };
  } catch (error) {
    if (completedFiles.length > 0) {
      try { reportCompleted(); }
      catch { warn("completed_event_invalid"); }
    }
    throw error;
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { launch: { type: "string" } }, strict: true });
  if (!values.launch) throw new Error("--launch is required");
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  try {
    process.stdout.write(`${JSON.stringify(await runDigestShardCommand(values.launch, controller.signal))}\n`);
  } finally {
    process.removeListener("SIGINT", abort);
    process.removeListener("SIGTERM", abort);
  }
}
