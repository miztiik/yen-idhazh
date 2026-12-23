/** Run one selected digest shard against the configured native worker boundaries. */
import { join } from "node:path";
import { WriterIdentitySchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { DigestSelectionEvidence } from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { BINDING_ENV } from "@idhazh/faithfulness-scorer";
import { StartItemWindowSchema } from "@idhazh/host-probes/profile-commands";
import { createBoundServingClient } from "@idhazh/llama-serving/binding";
import { z } from "zod";
import type { DigestTextAnalysisTransport } from "./analyze-digest-article";
import { DigestEvaluationPolicySchema, prepareDigestScoring } from "./build-digest-eval-row";
import { digestItemStartCells } from "./build-digest-item-health-row";
import type { DigestItemHealthMeasurements } from "./build-digest-item-health-row";
import { buildDigestPipelineInputs } from "./build-digest-pipeline-inputs";
import { requireObservedDigestPlan, verifyDigestServingPlan } from "./admit-digest-serving";
import type { DigestServing } from "./read-digest-serving-model";
import { createDigestModelExchange } from "./digest-model-exchange";
import { fitDigestSummaryArticle } from "./fit-digest-summary-article";
import type { FittedDigestArticle } from "./fit-digest-summary-article";
import { prepareDigestShardArticles } from "./prepare-digest-shard-articles";
import { prepareDigestShardWork } from "./prepare-digest-shard-work";
import { prepareDigestVisualAttemptRecorder } from "./prepare-digest-visual-attempt-recorder";
import type { DigestRecordCompletedFile } from "./prepare-digest-record-delivery";
import { processDigestShardWork } from "./process-digest-shard-work";
import { readDigestVisualHistory } from "./read-digest-visual-history";
import { digestWorkTraceContext, readDigestWorkSelection } from "./read-digest-work-selection";
import { beginDigestWork } from "./record-digest-work";
import { readDigestTaskReceipt } from "./read-digest-task-receipt";
import { measureDigestOperations } from "./measure-digest-operations";
import { observeDigestItemWindows } from "./observe-digest-item-window";
import { recordDigestOperationTotals } from "./record-digest-operation-totals";
import { createDigestTrace, readDigestTracingEnabled } from "./record-digest-trace";
import { createDigestWorkEvents } from "./record-digest-work-events";
import { resolveDigestPrivateDirectories } from "./resolve-digest-private-directories";
import { resumeDigestShard } from "./resume-digest-shard";
import { createDigestCaptureWriter } from "./write-digest-private-capture";
import { writeDigestPipelineInputs } from "./write-digest-item-members";

const WorkSettingsSchema = z.object({
  observability: DigestEvaluationPolicySchema.extend({ tracing_enabled: z.boolean() }),
  logging: z.object({
    item_lines: z.boolean().default(true), stage_lines: z.boolean().default(true),
    capture_prompts: z.boolean(), capture_replies: z.boolean(),
    waiting_heartbeat_seconds: StartItemWindowSchema.shape.waiting_heartbeat_seconds.default(30),
  }),
  extract: z.object({
    truncation_cap_tokens: z.int().positive(),
    min_source_words: z.int().nonnegative(),
  }),
  run: z.object({
    shard_timeout_minutes: z.number().positive().finite(),
    shard_wrap_up_minutes: z.number().nonnegative().finite(),
  }),
});

export async function readDigestWorkSettings(configDirectory: string) {
  return WorkSettingsSchema.parse(await Bun.file(join(configDirectory, "idhazh.json")).json());
}

export async function runDigestShard(input: {
  root: string;
  configDirectory?: string;
  reportPromptBudget?: boolean;
  selectedArticlesPath: string;
  itemsDirectory: string;
  performanceDirectory: string;
  captureDirectory?: string;
  evidenceDirectory?: string;
  visualAttemptStateRoot?: string;
  onVisualAttempt?: (file: DigestRecordCompletedFile) => void | Promise<void>;
  visualHistoryPath?: string;
  dispatchCount: number;
  shard: number;
  writer: WriterIdentity;
  plan?: DigestSelectionEvidence;
  signal: AbortSignal;
  faithfulness: boolean;
  serving?: DigestServing;
  textAnalysisTransport?: DigestTextAnalysisTransport;
  searchBinding?: string | null;
  /** The caller owns a private directory bound to this exact launch and selection. */
  resumeTrustedScope?: boolean;
  recording?: {
    machine: Parameters<typeof beginDigestWork>[0]["machine"];
    target: Parameters<typeof beginDigestWork>[0]["target"];
    inventory: Parameters<typeof beginDigestWork>[0]["inventory"];
    watch?: Parameters<typeof beginDigestWork>[0]["watch"];
    report: (result: { receipt?: Awaited<ReturnType<Awaited<ReturnType<typeof beginDigestWork>>["close"]>>;
      reused?: NonNullable<Awaited<ReturnType<typeof readDigestTaskReceipt>>>;
      operations?: Awaited<ReturnType<typeof recordDigestOperationTotals>>;
      error?: unknown }) => void | Promise<void>;
  };
}): Promise<{ planned: number; completed: number; abandoned: number }> {
  if ((input.visualAttemptStateRoot === undefined) !== (input.onVisualAttempt === undefined)) {
    throw new Error("Digest visual attempt storage and completion reporting must be supplied together");
  }
  const { performanceDirectory, captureDirectory, evidenceDirectory, visualAttemptStateRoot } =
    await resolveDigestPrivateDirectories(input);
  const started = performance.now();
  const writer = WriterIdentitySchema.parse(input.writer);
  const { plan } = input;
  const selection = await readDigestWorkSelection(input);
  if (plan !== undefined) requireObservedDigestPlan(plan);
  if (writer.shard !== input.shard || (plan !== undefined && input.faithfulness !== plan.controls.faithfulness)) {
    throw new Error("Digest worker identity or controls differ from the selected shard");
  }
  let recording = input.recording;
  if (recording !== undefined) {
    const execution = recording.machine.execution;
    if (execution.run_id !== writer.run_id || execution.attempt !== writer.attempt
      || execution.pipeline_name !== writer.pipeline_name || execution.shard !== writer.shard
      || execution.git_sha !== writer.git_sha || execution.runner_job !== writer.job
      || recording.machine.date !== selection.date) {
      try { await recording.report({ error: new Error("Digest recording execution differs from the selected shard") }); }
      catch { console.error(JSON.stringify({ event: "digest_performance_report_failed" })); }
      recording = undefined;
    }
  }
  const configDirectory = input.configDirectory ?? join(input.root, "config");
  const settings = await readDigestWorkSettings(configDirectory);
  const extracted = prepareDigestShardArticles({
    selection, shard: input.shard, dispatchCount: input.dispatchCount,
    truncationCapTokens: settings.extract.truncation_cap_tokens,
    minimumSourceWords: settings.extract.min_source_words,
  });
  if (extracted.length === 0) return { planned: 0, completed: 0, abandoned: 0 };
  const deadline = started + Math.max(
    (plan?.controls.shard_timeout_minutes ?? settings.run.shard_timeout_minutes) - settings.run.shard_wrap_up_minutes, 0,
  ) * 60_000;
  if (performance.now() >= deadline) throw new Error("Digest shard has no time left for preparation");
  input.signal.throwIfAborted();
  const serving = input.serving ?? createBoundServingClient({ root: input.root, signal: input.signal });
  if (plan !== undefined) verifyDigestServingPlan(plan, serving.binding);
  const exchange = await createDigestModelExchange(input.root, serving, configDirectory);
  const events = createDigestWorkEvents({ ...settings.logging, runId: writer.run_id, shard: writer.shard });
  const publishedMarks = await readDigestVisualHistory({
    root: input.root, visualHistoryPath: input.visualHistoryPath, on: selection.date, visuals: exchange.visuals,
  });
  const articles = extracted.map(item => ArticleSchema.parse({
    ...item.fields, section_id: null, tags: [],
  }));
  let runtimeFacts: DigestItemHealthMeasurements | undefined;
  const inputs = await buildDigestPipelineInputs({
    root: input.root, configDirectory, exchange, articles, signal: input.signal,
    reportPromptBudget: input.reportPromptBudget,
    onRuntimeFacts: facts => { runtimeFacts = facts; },
    onTurnMarkers: markers => {
      if (captureDirectory !== undefined || settings.logging.stage_lines) {
        exchange.onModelCall = createDigestCaptureWriter({
          directory: captureDirectory, markers,
          measurePrompt: settings.logging.stage_lines,
          keepPrompt: settings.logging.capture_prompts,
          keepReply: settings.logging.capture_replies,
        });
      }
    },
  });
  const prepared: FittedDigestArticle[] = [];
  for (const item of extracted) {
    prepared.push(await fitDigestSummaryArticle({ item, exchange, shardDeadline: deadline, signal: input.signal }));
  }
  const resumed = await resumeDigestShard({
    itemsDirectory: input.itemsDirectory, selection, writer, prepared, inputs,
    trustedScope: input.resumeTrustedScope === true,
    onSealed: events.countRetained,
  });
  input.signal.throwIfAborted();
  let reuseWorkReceipt = false;
  const reportedOperations = new Set<string>();
  if (recording !== undefined) {
    try {
      const reused = await readDigestTaskReceipt(recording.machine, "work", performanceDirectory);
      if (reused !== undefined) {
        if (input.resumeTrustedScope !== true) throw new Error("Retained Work receipt requires a trusted same-launch scope");
        reuseWorkReceipt = true;
        try { await recording.report({ reused }); }
        catch { console.error(JSON.stringify({ event: "digest_performance_report_failed" })); }
      }
      const operations: Awaited<ReturnType<typeof recordDigestOperationTotals>> = [];
      for (const taskName of ["encode-search-texts", "score-faithfulness-window", "run-ner-spacy"]) {
        const receipt = await readDigestTaskReceipt(recording.machine, taskName, performanceDirectory);
        if (receipt === undefined) continue;
        if (input.resumeTrustedScope !== true) throw new Error("Retained operation requires a trusted same-launch scope");
        operations.push({ taskName, receipt, reused: true });
      }
      if (operations.length > 0) {
        try {
          await recording.report({ operations });
          for (const operation of operations) reportedOperations.add(operation.taskName);
        } catch { console.error(JSON.stringify({ event: "digest_performance_report_failed" })); }
      }
    } catch (error) {
      try { await recording.report({ error }); }
      catch { console.error(JSON.stringify({ event: "digest_performance_report_failed" })); }
      recording = undefined;
    }
  }
  if (resumed.sealed.size === prepared.length) {
    return { planned: prepared.length, completed: resumed.sealed.size, abandoned: resumed.abandoned };
  }
  const operation = recording?.machine.context ?? digestWorkTraceContext(plan);
  const trace = createDigestTrace({
    writer, parent: operation, directory: performanceDirectory,
    assignedItemIds: new Set(prepared.map(item => item.selected.item_id)),
    enabled: await readDigestTracingEnabled(join(input.root, "config"), settings.observability.tracing_enabled),
    reportError: () => console.error(JSON.stringify({ event: "digest_trace_unavailable" })),
  });
  const observations = recording === undefined ? undefined : measureDigestOperations(operation);
  const scoring = await prepareDigestScoring({
    root: input.root, observability: settings.observability, runId: writer.run_id, requested: input.faithfulness,
    rawBinding: process.env[BINDING_ENV], operation, observations, trace,
    onUnmeasuredScore: () => observations?.markUnavailable("score-faithfulness-window"),
  });
  let recordVisual: Awaited<ReturnType<typeof prepareDigestVisualAttemptRecorder>> | undefined;
  if (visualAttemptStateRoot !== undefined && input.onVisualAttempt !== undefined) {
    try {
      recordVisual = await prepareDigestVisualAttemptRecorder({
        configDirectory, registryPath: join(input.root, "config", "ledgers.json"), stateRoot: visualAttemptStateRoot,
        selection, writer, exchange, onCompleted: input.onVisualAttempt,
        ...(plan === undefined ? {} : { plan }),
      });
    } catch {
      input.signal.throwIfAborted();
      console.error(JSON.stringify({ event: "digest_visual_attempt_unavailable", stage: "setup" }));
    }
  }
  let observed: Awaited<ReturnType<typeof beginDigestWork>> | undefined;
  const itemWindow = recording?.target == null ? undefined : observeDigestItemWindows({
    machine: recording.machine, target: recording.target,
    server: recording.inventory.processes.find(entry => entry.role === "model-server" && entry.slot === 0)?.pin ?? null,
    waitingHeartbeatSeconds: settings.logging.waiting_heartbeat_seconds,
    warn: stage => console.error(JSON.stringify({ event: "digest_item_measurement_unavailable", stage })),
  });
  let finalized = resumed.finalized;
  let result: Awaited<ReturnType<typeof processDigestShardWork>> | undefined;
  let failure: { cause: unknown } | undefined;
  try {
    await writeDigestPipelineInputs(input.itemsDirectory, inputs);
    const work = await prepareDigestShardWork({
      root: input.root, prepared,
      itemsDirectory: input.itemsDirectory, signal: input.signal,
      textAnalysisTransport: input.textAnalysisTransport,
      searchBinding: input.searchBinding,
      sealedItemIds: resumed.sealed,
      operation, observations, trace, events,
      onItemStarted: settings.logging.item_lines ? (article, startedAt) => events.itemStarted({
        ...digestItemStartCells(selection, writer, article, plan), ...runtimeFacts,
        model_id: exchange.runtime.modelId, cpu_model: recording?.machine.cpuModel,
        item_started_at: startedAt,
      }) : undefined,
      onReady: async () => {
        if (recording === undefined || reuseWorkReceipt) return;
        try {
          observed = await beginDigestWork({ ...recording, signal: input.signal });
        } catch (error) {
          if (input.signal.aborted) throw error;
          try { await recording.report({ error }); }
          catch { console.error(JSON.stringify({ event: "digest_performance_report_failed" })); }
        }
      },
    });
    result = await processDigestShardWork({
      selection, writer, work, itemsDirectory: input.itemsDirectory,
      ...(plan === undefined ? {} : { plan }),
      exchange, contextTokens: exchange.contextWindowTokens!, scoring, publishedMarks, deadline,
      signal: input.signal, evidenceDirectory, recordVisual,
      openItemWindow: itemWindow, cpuModel: recording?.machine.cpuModel, runtimeFacts, events,
      onModelCall: observation => observed?.observeModelCall(observation),
      onFinalized: () => { finalized += 1; },
    });
  } catch (cause) {
    failure = { cause };
  }
  if (observed !== undefined && recording !== undefined) {
    try {
      const receipt = await observed.close(
        input.signal.aborted ? "cancelled" : failure === undefined ? "success" : "error", finalized,
      );
      await recording.report({ receipt });
    } catch (error) {
      try { await recording.report({ error }); }
      catch { console.error(JSON.stringify({ event: "digest_performance_report_failed" })); }
    }
  }
  if (observations !== undefined && recording !== undefined) {
    try {
      const operations = await recordDigestOperationTotals(
        recording.machine, observations, performanceDirectory, input.resumeTrustedScope === true,
      );
      const unreported = operations.filter(operation => !operation.reused || !reportedOperations.has(operation.taskName));
      if (unreported.length > 0) await recording.report({ operations: unreported });
    } catch (error) {
      try { await recording.report({ error }); }
      catch { console.error(JSON.stringify({ event: "digest_performance_report_failed" })); }
    }
  }
  try { await trace.seal(); }
  catch { console.error(JSON.stringify({ event: "digest_trace_seal_unavailable" })); }
  if (failure !== undefined) throw failure.cause;
  if (result === undefined) throw new Error("Digest work ended without a shard result");
  if (!input.signal.aborted) events.shardDone();
  return {
    planned: prepared.length,
    completed: resumed.sealed.size + result.completed,
    abandoned: resumed.abandoned + result.abandoned,
  };
}
