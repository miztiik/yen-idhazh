/** How is one source prepared against a single verified publication base? */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { SearchModelConfigSchema } from "../../text-encoder/src/declare-search-contracts";
import type { RetryDigestSearch } from "../../../backend/digest-publication/src/run-retry-digest-search";
import { assembleDigestDay } from "../../../backend/digest-publication/src/assemble-digest-day";
import type { AdmittedDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import { ownStoryServices } from "../../cluster-stories/src/own-story-services";
import { createPublisherReceipt } from "./create-publisher-receipt";
import { materializeCandidateSiteInputs } from "./materialize-candidate-site-inputs";
import { prepareDigestDelivery } from "./prepare-digest-delivery";
import { readPublisherExecutionConfig, requirePublisherProcessConfig } from "./prepare-publisher-execution-config";
import type { PublisherExecutionConfig } from "./prepare-publisher-execution-config";
import { prepareVerifiedStoryDraft, prepareVerifiedStoryHistory } from "./prepare-verified-story-draft";
import { inspectVerifiedDigestCandidate, publishVerifiedDigestDay } from "./publish-verified-digest-day";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import type { PublisherPerformance } from "./record-publisher-performance";
import { readDigestAssemblySettings } from "./read-digest-assembly-settings";
import { readDigestConsoleSettings } from "./read-digest-console-settings";
import { readDigestObservationSettings } from "./read-digest-observation-settings";
import type { readDigestRunRecordSettings } from "./read-digest-run-record-settings";
import { readSourceHealthConfig, sourceHealthDays } from "./read-source-health";
import { readVerifiedDigestBase } from "./read-verified-digest-base";
import { projectTopStoriesPolicy } from "./request-owned-story-day";
import { checkCandidateDay, runCandidateSiteGates } from "./run-candidate-site-gates";
import { stageDigestCandidate } from "./stage-digest-candidate";
import type { DigestStagingRegistrations } from "./stage-digest-candidate";
import { stageDigestConsole } from "./stage-digest-console";
import type { createDigestCorpusStager } from "./stage-digest-corpus";
import { stageDigestObservations } from "./stage-digest-observations";
import { stageDigestRunShards } from "./stage-digest-run-shards";
import { stageDigestSourceHealth } from "./stage-digest-source-health";
import { stagePublishedEvidence } from "./stage-published-evidence";
import { stageStoryClustersEvidence } from "./stage-story-clusters-evidence";
import { stageTopStoriesObservations } from "./stage-top-stories-observations";
import type { preparePublisherStartup } from "./prepare-publisher-startup";
import type { WriterIdentity } from "@idhazh/common-contracts";

type Settings = Awaited<ReturnType<typeof readDigestAssemblySettings>>;
type RecordSettings = Awaited<ReturnType<typeof readDigestRunRecordSettings>>;

// These legacy fields are zero because writers file rows directly, without a queue.
const NO_QUEUED_ROWS = 0;

export async function preparePublisherCandidate(input: {
  prepared: Awaited<ReturnType<typeof preparePublisherStartup>>;
  snapshot: PublisherBaseSnapshot;
  config: PublisherExecutionConfig;
  admission: AdmittedDigestInput;
  writer: WriterIdentity;
  source: "current" | "retained" | "handoff";
  mode: "publish" | "check-only";
  assemblySettings: Settings;
  recordSettings: RecordSettings;
  registrations: DigestStagingRegistrations;
  completedAt: string;
  firstCandidate: boolean;
  previousSearch?: RetryDigestSearch;
  landedEvidence?: Readonly<Record<string, number>>;
  /** Admitted Work files the console band reads even when they are not on the base. */
  workFiles?: readonly { path: string; bytes: Uint8Array }[];
  corpus: ReturnType<typeof createDigestCorpusStager>;
  performance: PublisherPerformance;
  limits: PublisherBaseLimits;
  control: PublisherBaseControl & { signal: AbortSignal };
}) {
  const { snapshot, admission, writer, control, prepared } = input;
  const { configRoot } = readPublisherExecutionConfig({ snapshot, config: input.config });
  const date = admission.workers.selection.date;
  const history = await prepareVerifiedStoryHistory({
    snapshot, config: input.config, date, now: input.completedAt, preparedCutoff: null,
    publish: input.mode === "publish",
  });
  const verified = await readVerifiedDigestBase({ snapshot, history, admission });
  const assembly = { ...input.assemblySettings, completedAt: input.completedAt };
  const base = {
    ...verified.base, publishedUrlKeys: verified.publishedUrlKeys,
    monthDays: verified.monthDays, chartPaths: verified.chartPaths, scoreRows: [], healthRows: [],
  };
  const inspection = inspectVerifiedDigestCandidate({ admission, assembly, base }, base);
  const draft = assembleDigestDay({
    ...assembly, workers: admission.workers, existingDay: base.day,
    acceptedFragments: base.fragments, publishedUrlKeys: base.publishedUrlKeys,
  });
  const gate = {
    repository: snapshot.repositoryRoot, date, configRoot,
    maxFileBytes: input.limits.maxFileBytes,
    stopTimeoutMs: prepared.startup.server.supervision.forced_exit_timeout_ms,
    control,
  };
  if (!draft.changed) {
    const permissions = { add: [], replace: [], delete: [] };
    const batch = await snapshot.prepare({ writes: [], deletions: [], permissions });
    const receipt = createPublisherReceipt({ writer, batch });
    if (base.day !== null) {
      const consoleExists = await snapshot.hasDirectory("frontend/public/console");
      if (input.mode === "check-only") {
        const path = "frontend/public/publication.json";
        const inventory = (await snapshot.readNamed([path])).get(path);
        if (inventory == null) throw new Error("Publication inventory is absent from the base");
        const target = join(snapshot.outputRoot, ...path.split("/"));
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, inventory.bytes, { flag: "wx", signal: control.signal });
        if (consoleExists) await mkdir(join(snapshot.outputRoot, "frontend", "public", "console"), { recursive: true });
        if (input.firstCandidate) {
          const roots = await materializeCandidateSiteInputs({
            snapshot, control, limits: input.limits, execution: input.config,
          });
          await runCandidateSiteGates({ ...gate, ...roots });
        } else {
          await checkCandidateDay({
            ...gate, digestRoot: join(snapshot.outputRoot, "frontend", "public", "digest"),
            stateRoot: join(snapshot.outputRoot, "state"),
          });
        }
      } else {
        const dayDir = `frontend/public/digest/${date.replaceAll("-", "/")}`;
        const entries = await snapshot.listDayEntries(dayDir);
        if (consoleExists) {
          await mkdir(join(snapshot.inputRoot, "frontend", "public", "console"), { recursive: true });
        }
        await snapshot.materializeNamed([
          ...entries.filter(entry => entry.path.endsWith(".json")).map(entry => entry.path),
          "frontend/public/console/band.json",
        ]);
        await checkCandidateDay({
          ...gate, digestRoot: join(snapshot.inputRoot, "frontend", "public", "digest"),
          stateRoot: join(snapshot.inputRoot, "state"),
        });
      }
    }
    return { kind: "unchanged" as const, assembly: draft, receipt, batch, permissions, confirmationPaths: [] };
  }

  const [observationsConfig, consoleConfig, model, sourceConfig] = await Promise.all([
    readDigestObservationSettings({ snapshot, config: input.config }),
    readDigestConsoleSettings({ snapshot, config: input.config }),
    readFile(join(configRoot, "idhazh.json"), "utf8").then(text => SearchModelConfigSchema.parse(JSON.parse(text))),
    readSourceHealthConfig(configRoot),
  ]);
  const observations = await stageDigestObservations({
    snapshot, configRoot, digestRoot: "frontend/public/digest", windowDays: consoleConfig.settings.windowDays,
    admission: admission.workers, writer, settings: observationsConfig.settings,
    extraction: observationsConfig.extraction, healthRegistration: observationsConfig.healthRegistration,
    evaluationRegistration: observationsConfig.evaluationRegistration, signal: control.signal,
    sourceHealthDays: sourceHealthDays(sourceConfig, input.completedAt.slice(0, 10)),
    ...(input.workFiles === undefined ? {} : { workFiles: input.workFiles }),
  });
  const candidateBase = { ...base, scoreRows: observations.scoreRows.rows, healthRows: observations.healthRows.rows };
  const policy = projectTopStoriesPolicy(JSON.parse(await readFile(join(configRoot, "idhazh.json"), "utf8")));

  async function produce(cluster: Parameters<typeof stageStoryClustersEvidence>[0]["cluster"] | null, signal: AbortSignal) {
    const verifiedDraft = inspection.kind === "changed"
      ? await prepareVerifiedStoryDraft({ snapshot, history, admission, assembly }) : null;
    await requirePublisherProcessConfig({ snapshot, config: input.config, control });
    const result = await publishVerifiedDigestDay({
      snapshot, history,
      candidate: {
        admission, base: candidateBase, assembly,
        search: {
          root: snapshot.repositoryRoot, run: prepared.startup.run,
          operation: prepared.startup.run.context, encoder: { model_id: model.classification_encoding.model_id },
          observe: timing => input.performance.observe("encode-search-texts", timing),
          ...(input.previousSearch === undefined ? {} : { previous: input.previousSearch }),
        },
        manifest: { runner: prepared.startup.runner, settings: input.recordSettings },
        signal,
      },
      story: verifiedDraft === null ? null : { draft: verifiedDraft, cluster: cluster! },
    });
    const candidate = result.candidate;
    if (!candidate.assembly.changed || candidate.assembly.day === null || candidate.manifest === null) {
      throw new Error("Changed candidate did not produce its day and manifest");
    }
    const staged = await stageDigestCandidate({
      snapshot, candidate, registrations: input.registrations, signal,
    });
    const digestJson = candidate.assembly.dayJson ?? verified.base.dayJson;
    if (digestJson === null) throw new Error("Candidate has no canonical digest");
    const story = cluster === null ? {
      baseCommit: snapshot.baseCommit, writes: [], permissions: { add: [], replace: [], delete: [] },
    } : await stageStoryClustersEvidence({
      snapshot, history, cluster, state: result.story?.candidateClusterState ?? null,
      digestJson, writer, reuseDraft: false, control, maxFileBytes: input.limits.maxFileBytes,
    });
    const [published, runShards, topStories] = await Promise.all([
      stagePublishedEvidence({
        snapshot, assembly: candidate.assembly, workers: admission.workers,
        registration: observationsConfig.publishedRegistration, settings: observationsConfig.settings, writer, signal,
      }),
      stageDigestRunShards({
        snapshot, manifest: candidate.manifest, writer, signal, settings: observationsConfig.settings,
        registration: observationsConfig.runShardsRegistration,
      }),
      inspection.kind === "legacy"
        ? Promise.resolve({
          baseCommit: snapshot.baseCommit, writes: [], permissions: { add: [], replace: [], delete: [] },
        })
        : stageTopStoriesObservations({
          snapshot, digestJson, selection: result.story?.topStoriesObservations ?? null,
          policy, writer, settings: observationsConfig.settings,
          selectedRegistration: observationsConfig.selectedRegistration, runRegistration: observationsConfig.runRegistration,
          control, maxFileBytes: input.limits.maxFileBytes,
        }),
    ]);
    const sourceHealth = await stageDigestSourceHealth({
      snapshot, configRoot, config: sourceConfig, runId: writer.run_id, generatedAt: input.completedAt,
      context: prepared.startup.run.context, signal,
    });
    const console = await stageDigestConsole({
      snapshot, candidate: staged, registrations: input.registrations, date, generatedAt: input.completedAt,
      configRoot, ...consoleConfig,
      sources: sourceHealth.rows.map(row => ({
        retired: row.retired, reliability: row.reliability, reliability_articles: row.reliability_articles,
        publications: row.publications, source_failures: row.source_failures,
      })),
      compaction: { compactionLagDays: NO_QUEUED_ROWS, rowsUncompacted: NO_QUEUED_ROWS, coversThrough: date },
      signal,
    });
    const corpus = input.mode === "publish"
      ? await input.corpus({ snapshot, writer, date, control, source: input.source }) : null;
    const delivery = await prepareDigestDelivery({
      snapshot, candidate: staged, observations, runShards, published, story, topStories,
      console, sourceHealth, corpus, writer, signal,
      ...(input.landedEvidence === undefined ? {} : { landedEvidence: input.landedEvidence }),
    });
    if (input.firstCandidate) {
      const roots = await materializeCandidateSiteInputs({
        snapshot, control, limits: input.limits, execution: input.config,
      });
      await runCandidateSiteGates({ ...gate, ...roots });
    } else {
      await checkCandidateDay({
        ...gate, digestRoot: join(snapshot.outputRoot, "frontend", "public", "digest"),
        stateRoot: join(snapshot.outputRoot, "state"),
      });
    }
    return { kind: "changed" as const, assembly: candidate.assembly, search: candidate.searchCompleted, ...delivery };
  }

  if (inspection.kind === "legacy") return produce(null, control.signal);
  await requirePublisherProcessConfig({ snapshot, config: input.config, control });
  const owned = await ownStoryServices({
    root: snapshot.repositoryRoot, configDir: configRoot, runId: prepared.startup.run.run_id,
    attempt: prepared.startup.run.attempt, signal: control.signal,
    performance: { context: prepared.startup.run.context, observe: input.performance.observe },
    execute: (services, signal) => produce(services.cluster, signal),
  });
  if (owned.exitCode !== 0 || owned.value === undefined) throw new Error("Owned story services did not complete");
  return owned.value;
}
