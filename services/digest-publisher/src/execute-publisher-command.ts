/** How does one admitted command publish against successive verified bases? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { OperationMetadataSchema, type OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import {
  calculatePushBackoffMs, commitPreparedBatch, PreparedBatchDeliveryError, SafePersistDataCommitterSchema,
} from "@idhazh/data-delivery";
import type { RetryDigestSearch } from "../../../backend/digest-publication/src/run-retry-digest-search";
import { admitPublisherSource } from "./admit-publisher-source";
import { DIGEST_PUBLISH_VERSION, PublishDigestRequestSchema, PublishDigestResultSchema } from "./declare-publisher-contracts";
import type { PublishDigestRequest } from "./declare-publisher-contracts";
import { landAdmittedWorkEvidence } from "./land-admitted-work-evidence";
import { preparePublisherCandidate } from "./prepare-publisher-candidate";
import { preparePublisherExecutionConfig, readPublisherExecutionConfig } from "./prepare-publisher-execution-config";
import type { preparePublisherStartup } from "./prepare-publisher-startup";
import { checkControl } from "./publisher-base-git";
import { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import { PublisherCommandError } from "./publisher-command-error";
import { readDigestAssemblySettings } from "./read-digest-assembly-settings";
import { readDigestIntakeSettings } from "./read-digest-intake-settings";
import { loadDigestPublisherSettings } from "./read-digest-publisher-settings";
import { readDigestRunRecordSettings } from "./read-digest-run-record-settings";
import { withPublisherPerformance } from "./record-publisher-performance";
import { DigestPlanMismatch } from "./resolve-digest-artifact-inputs";
import { retainCheckedPublisherCandidate } from "./retain-checked-publisher-candidate";
import { readDigestStagingRegistrations } from "./stage-digest-candidate";
import { createDigestCorpusStager } from "./stage-digest-corpus";
import { writePublisherReceipt } from "./write-publisher-receipt";

export { PublisherCommandError } from "./publisher-command-error";

async function reportCleanupFailure(
  close: () => Promise<void>,
  code: "PUBLISHER_SNAPSHOT_CLEANUP_FAILED" | "PUBLISHER_SOURCE_CLEANUP_FAILED",
) {
  try {
    await close();
  } catch {
    writeEventLine({ code });
  }
}

export async function executeAdmittedPublisher(input: {
  prepared: Awaited<ReturnType<typeof preparePublisherStartup>>;
  request: PublishDigestRequest;
  source: Pick<Awaited<ReturnType<typeof admitPublisherSource>>, "admission" | "writer">;
  settings: Awaited<ReturnType<typeof loadDigestPublisherSettings>>;
  control: import("./publisher-base-git").PublisherBaseControl & { signal: AbortSignal };
  performance: import("./record-publisher-performance").PublisherPerformance;
  /** Work evidence the landing confirmed (by state-relative path to byte count) and the admitted files the band may read. */
  workEvidence?: {
    landed: Readonly<Record<string, number>>;
    files: readonly { path: string; bytes: Uint8Array }[];
  };
}) {
  const { prepared, request, source, settings, control, performance, workEvidence } = input;
  const { signal } = control;
  const root = prepared.authority.repository;
  const revision = prepared.authority.revision;
  const [assemblySettings, recordSettings, registrations] = await Promise.all([
    readDigestAssemblySettings({ repository: root, revision, control, limits: settings.limits }),
    readDigestRunRecordSettings({ repository: root, admission: source.admission, control, limits: settings.limits }),
    readDigestStagingRegistrations({ repository: root, revision, control, limits: settings.limits }),
  ]);
  const corpus = createDigestCorpusStager();
  const scratchParent = join(root, "backend", "var");
  let previousSearch: RetryDigestSearch | undefined;
  let failures = 0;
  async function candidate() {
    const snapshot = await PublisherBaseSnapshot.create({
      repository: root, scratchParent, control, limits: settings.limits,
    });
    try {
      const config = await preparePublisherExecutionConfig({
        snapshot, revision, control, limits: settings.limits,
      });
      const configRoot = readPublisherExecutionConfig({ snapshot, config }).configRoot;
      const committer = SafePersistDataCommitterSchema.parse(JSON.parse(
        await readFile(join(configRoot, "data-delivery.json"), "utf8"),
      ));
      const completedAt = `${new Date().toISOString().slice(0, 19)}Z`;
      const preparedCandidate = await preparePublisherCandidate({
        prepared, snapshot, config, admission: source.admission, writer: source.writer,
        source: request.source, mode: request.mode, assemblySettings, recordSettings, registrations,
        completedAt, firstCandidate: failures === 0, corpus, performance, limits: settings.limits, control,
        ...(previousSearch === undefined ? {} : { previousSearch }),
        ...(workEvidence === undefined ? {} : { landedEvidence: workEvidence.landed, workFiles: workEvidence.files }),
      });
      return { snapshot, committer, preparedCandidate };
    } catch (error) {
      await reportCleanupFailure(() => snapshot.dispose(), "PUBLISHER_SNAPSHOT_CLEANUP_FAILED");
      throw error;
    }
  }
  let current = await performance.measure("assemble", candidate);
  const runCandidateLoop = async () => {
    for (;;) {
      const { snapshot, preparedCandidate, committer } = current;
      let retry = false;
      try {
        if (request.source === "handoff" && request.mode === "check-only") {
          await retainCheckedPublisherCandidate({
            directory: prepared.directory, sourceRoot: snapshot.outputRoot, batch: preparedCandidate.batch,
            maxFileBytes: settings.limits.maxFileBytes, signal,
          });
        }
        await writePublisherReceipt({
          directory: prepared.directory, receipt: preparedCandidate.receipt, signal,
        });
        const { assembly, receipt } = preparedCandidate;
        const result = (status: "landed" | "already-on-main" | "no-changes" | "checked-only",
          observedTip: string | null) => PublishDigestResultSchema.parse({
          version: DIGEST_PUBLISH_VERSION, status, date: assembly.date,
          source_run_id: source.admission.source.runId, source_attempt: source.admission.source.attempt,
          source_revision: source.admission.source.revision, items_planned: assembly.itemsPlanned,
          items_published: assembly.itemsPublished, items_failed: assembly.itemsFailed,
          observed_tip: observedTip, receipt_sha256: receipt.sha256,
        });
        if (request.mode === "check-only") return result("checked-only", null);
        const permissions = preparedCandidate.permissions;
        const permittedPaths = [...new Set([...permissions.add, ...permissions.replace, ...permissions.delete])];
        try {
          const delivered = await commitPreparedBatch({
            sourceRoot: snapshot.outputRoot, repository: root, permittedPaths, committer,
            message: `digest: publish ${assembly.date}`,
            remainingDeadlineSeconds: checkControl(control) / 1000, batch: preparedCandidate.batch,
          }, { signal, confirmationPaths: preparedCandidate.confirmationPaths });
          return result(delivered.status, delivered.observed_tip);
        } catch (error) {
          if (!(error instanceof PreparedBatchDeliveryError) || error.code !== "base_moved") throw error;
          if (preparedCandidate.kind === "changed") {
            if (preparedCandidate.search === null) throw new Error("Changed candidate has no completed search");
            previousSearch = preparedCandidate.search;
          }
          retry = true;
        }
      } finally {
        await reportCleanupFailure(() => snapshot.dispose(), "PUBLISHER_SNAPSHOT_CLEANUP_FAILED");
      }
      if (!retry) throw new Error("Publisher retry was not selected");
      failures++;
      const delay = calculatePushBackoffMs(settings.retry, failures);
      if (delay >= checkControl(control)) throw new Error("Publisher deadline exhausted before retry");
      await sleep(delay, undefined, { signal });
      current = await candidate();
    }
  };
  return request.mode === "check-only"
    ? await runCandidateLoop()
    : await performance.measure("publish-digest-day", runCandidateLoop);
}

export async function executePublisherCommand(input: {
  prepared: Awaited<ReturnType<typeof preparePublisherStartup>>;
  request: PublishDigestRequest;
  signal: AbortSignal;
  context?: OperationMetadata;
  onLinked?: (context: OperationMetadata) => void;
}) {
  const { prepared } = input;
  let request: PublishDigestRequest;
  try {
    request = PublishDigestRequestSchema.parse(input.request);
  } catch (error) {
    throw new PublisherCommandError("INPUT", "Invalid publisher command", error);
  }
  const initial = prepared.authority.startPublication(input.signal);
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(checkControl(initial))]);
  const control = { ...initial, signal };
  const root = prepared.authority.repository;
  const revision = prepared.authority.revision;
  try {
    const settings = await loadDigestPublisherSettings({ repository: root, revision, control });
    const intake = await readDigestIntakeSettings({ repository: root, revision, control, limits: settings.limits });
    let handoffAdmitted = false;
    const run = { ...prepared.startup.run };
    return await withPublisherPerformance({
      root, directory: prepared.directory, run, revision,
      job: prepared.startup.job, signal,
      allowWrites: () => prepared.startup.writesAllowed && request.mode === "publish"
        && (request.source !== "handoff" || handoffAdmitted),
    }, async performance => {
      let source: Awaited<ReturnType<typeof admitPublisherSource>>;
      try {
        const admit = () => admitPublisherSource({ prepared, request, limits: intake, control });
        source = request.source !== "current" ? await performance.measure("restore-digest-inputs", admit) : await admit();
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof DigestPlanMismatch) throw new PublisherCommandError("PLAN_MISMATCH", error.message, error);
        throw new PublisherCommandError("INPUT", "Digest source admission failed", error);
      }
      try {
        if ("links" in source) {
          run.context = OperationMetadataSchema.parse({ ...(input.context ?? run.context), links: source.links });
          input.onLinked?.(run.context);
          handoffAdmitted = true;
        }
        const workEvidence = "workEvidence" in source && source.workEvidence !== undefined
          ? await landAdmittedWorkEvidence({
            prepared, evidence: source.workEvidence, mode: request.mode, settings, intake, control,
          }) : undefined;
        return await executeAdmittedPublisher({
          prepared: { ...prepared, startup: { ...prepared.startup, run } }, request, source, settings, control, performance,
          ...(workEvidence === undefined ? {} : { workEvidence }),
        });
      } finally {
        const dispose = source.dispose;
        if (dispose !== undefined) {
          await reportCleanupFailure(dispose, "PUBLISHER_SOURCE_CLEANUP_FAILED");
        }
      }
    });
  } catch (error) {
    if (error instanceof PreparedBatchDeliveryError || error instanceof PublisherCommandError) throw error;
    if (input.signal.aborted) throw input.signal.reason;
    throw new PublisherCommandError("CHECK", "Digest publication check failed", error);
  }
}
