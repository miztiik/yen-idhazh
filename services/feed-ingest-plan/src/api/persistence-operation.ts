/** Finalize one immutable selection into an artifact and an allowlisted committed projection. */
import { randomUUID, createHash } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  PartitionedFeedBatchSchema, SelectedFeedBatchSchema, StageReferenceRequestSchema, SelectedArticleRowContract,
  DigestSelectedArticlesArtifactSchema, DIGEST_SELECTED_ARTICLES_VERSION, SelectedArticlesArtifactSchema, selectedArticleMetadata,
  deriveDigestItemId,
} from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import type { PersistLedgerResult } from "@idhazh/ledger-file-writer";
import type { PlanInputs } from "../load-plan-inputs";
import type { PlanRuntime } from "../run-feed-plan";
import { requireStageConfiguration } from "./selection-operation";
import { stageStore } from "./stage-store";
import { selectedArtifactPath } from "../selected-artifact-path";
import { PlanError } from "./plan-request";
import { appendDocumentTiming, currentExecutionState, registerStageExecution } from "./document-state";
import { recordStandaloneRun, rememberCompletedSelection } from "./record-standalone-run";
import { healthFingerprint } from "./feed-health-state-operation";
import { createStageLogger } from "../logging/structured-logger";
import { withPlannerFailure } from "./plan-failure";
import { retainFailureThroughCleanup } from "./retain-failure-through-cleanup";
import { commandContext, operationMetadata, operationRunContext } from "./operation-context";
import { collectionForRun, combinedCollectionForPersistence } from "./collection-operation";
import { DEFERRED_REJECTIONS } from "./stage-response.schema";
import { writeRejectedArticles } from "../record-harvest-failures";
import type { OperationMetadata } from "@idhazh/common-contracts";

type PersistedOutput = {
  files: PersistLedgerResult; artifact: string; selected_count: number;
  rejected_files: Awaited<ReturnType<typeof writeRejectedArticles>> | typeof DEFERRED_REJECTIONS;
  run_files?: PersistLedgerResult; run_status?: "completed" | "partial" | "failed";
};
type Result = PersistedOutput & OperationMetadata;
const finalized = new WeakMap<object, { fingerprint: string; result: Promise<PersistedOutput> }>();
export async function executePersistence(raw: unknown, inputs: PlanInputs, runtime: PlanRuntime): Promise<Result> {
  const request = StageReferenceRequestSchema.parse(raw);
  const store = stageStore(inputs);
  const held = store.inspect(request.links[0]);
  const batch = held.stage === "selected" && !inputs.harvest.config.partition.enabled
    ? { ...store.read("selected", request.links[0], SelectedFeedBatchSchema), strategy: "none" as const, dispatch_count: 0 }
    : store.read("partitioned", request.links[0], PartitionedFeedBatchSchema);
  const claim = store.ownership(batch);
  requireStageConfiguration(batch, inputs, runtime);
  const combined = combinedCollectionForPersistence(inputs, batch, claim);
  const operation = commandContext(runtime, collectionForRun(inputs, batch.context.run_id)?.context, [batch]);
  const context = { ...batch.context, ...operation };
  const path = selectedArtifactPath(inputs.settings.inputs.artifact_root, batch.context);
  const target = resolve(inputs.root, ...path.split("/"));
  const state = currentExecutionState(inputs, batch.context.run_id);
  let finalizedHealth = claim.health_fingerprint;
  if (state !== undefined) {
    const document = await state;
    finalizedHealth ??= document.health_fingerprint;
  } else if (claim.scope !== "plan") {
    registerStageExecution(inputs, operationRunContext(batch), "partition", null);
  }
  if (finalizedHealth !== null && finalizedHealth !== healthFingerprint(batch.health_rows)) {
    throw new PlanError("REQUEST_CONFLICT", "Selection differs from this execution's finalized health capture", "links");
  }
  await rememberCompletedSelection(inputs, batch);
  const header = {
    run_id: batch.context.run_id, attempt: batch.context.writer.attempt,
    date: batch.context.date, evaluated_at: batch.evaluated_at,
  };
  const content = batch.articles.map(article => ({ ...selectedArticleMetadata(article), article_text: article.article_text }));
  const extractions = combined?.selectedExtractions;
  if (combined?.parsedArticles !== undefined && (extractions === undefined
    || content.some(article => !extractions.has(article.url_key)))) {
    throw new PlanError("ARTIFACT_INVALID", "Digest persistence lacks the exact selected occurrences");
  }
  const tiers = new Map(inputs.harvest.sources.map(source => [source.id, source.tier]));
  if (extractions !== undefined && content.some(article => !tiers.has(article.feed_id))) {
    throw new PlanError("ARTIFACT_INVALID", "Digest persistence lacks the configured tier of a selected feed");
  }
  const artifact = extractions === undefined ? SelectedArticlesArtifactSchema.parse({
    ...header, schema_version: SelectedArticleRowContract.schemaVersion, articles: content,
  }) : DigestSelectedArticlesArtifactSchema.parse({
    ...header, schema_version: DIGEST_SELECTED_ARTICLES_VERSION,
    producer_sha: batch.context.writer.git_sha, config_sha256: batch.config_sha256,
    rank_offset: inputs.harvest.config.curate_articles.substance.headline_hype_penalty,
    articles: content.map(article => ({
      ...article, ...extractions.get(article.url_key),
      tier: tiers.get(article.feed_id), item_id: deriveDigestItemId(article.url_key),
    })),
  });
  const bytes = JSON.stringify(artifact);
  const fingerprint = createHash("sha256").update(JSON.stringify({
    artifact, rejected_articles: batch.rejected_articles, strategy: batch.strategy, dispatch_count: batch.dispatch_count,
  })).digest("hex");
  const previous = finalized.get(claim);
  if (previous !== undefined) {
    if (previous.fingerprint !== fingerprint) throw new PlanError("REQUEST_CONFLICT", "This execution already finalized a different selection or partition", "links");
    return { ...operationMetadata(context), ...await previous.result };
  }
  let failureOutcomeSaved = false;
  const result = (async (): Promise<PersistedOutput> => {
    const began = performance.now();
    const emit = createStageLogger(context, inputs.event_source, runtime.log);
    emit("persist", "started");
    try {
      const metadata = batch.articles.map(article => ({
        ...selectedArticleMetadata(article), run_id: batch.context.run_id, attempt: batch.context.writer.attempt, date: batch.context.date,
      }));
      const directory = dirname(target);
      const temporary = `${target}.${randomUUID()}.tmp`;
      await mkdir(directory, { recursive: true });
      try {
        await writeFile(temporary, bytes, { flag: "wx" });
        await rename(temporary, target);
      } finally { await rm(temporary, { force: true }); }
      const files = await persistLedger({
        ledger: "selected-articles", rowContract: SelectedArticleRowContract, rows: metadata,
        registryEntry: inputs.registrations.selected_articles, outputRoot: inputs.outputRoot,
        writerContext: batch.context.writer, ledgerSettings: inputs.ledgerSettings, period: { tier: "raw", covers: batch.context.date },
      });
      if (files.status === "skipped") throw new Error("Selected metadata write was refused");
      const rejectedFiles = combined === undefined
        ? await writeRejectedArticles(batch.rejected_articles, batch.context, inputs) : DEFERRED_REJECTIONS;
      await appendDocumentTiming(inputs, batch.context.run_id, { operation: "persist", duration_ms: Math.round(performance.now() - began), status: "completed" });
      const run = await recordStandaloneRun(inputs, batch, path);
      emit("persist", "completed", { output_count: metadata.length,
        duration_ms: Math.round(performance.now() - began), artifact: path });
      if (combined !== undefined) combined.persistedRejections = batch.rejected_articles;
      return { files, rejected_files: rejectedFiles, artifact: path, selected_count: metadata.length,
        ...(run === undefined ? {} : { run_files: run.files, run_status: run.row.status }) };
    } catch (error) {
      const failure = withPlannerFailure(error, {
        operation: "persist", execution: context, limits: inputs.settings.diagnostics.failure,
      });
      emit("persist", "failed", { failure_code: "PERSIST_FAILED",
        duration_ms: Math.round(performance.now() - began), failure: failure.failure });
      throw await retainFailureThroughCleanup(failure, {
        operation: "persist", execution: context, limits: inputs.settings.diagnostics.failure,
      }, [
        { operation: "record-run", execute: () => appendDocumentTiming(inputs, batch.context.run_id, {
          operation: "persist", duration_ms: Math.round(performance.now() - began), status: "failed",
        }) },
        { operation: "record-run", execute: async () => {
          const failed = await recordStandaloneRun(inputs, batch, null, "PERSIST_FAILED");
          failureOutcomeSaved = failed !== undefined;
        } },
      ]);
    }
  })();
  finalized.set(claim, { fingerprint, result });
  try { return { ...operationMetadata(context), ...await result }; }
  catch (error) {
    if (!failureOutcomeSaved) finalized.delete(claim);
    throw error;
  }
}
