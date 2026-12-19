/** How is a validated run projected against one materialized publication base? */
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import type { SearchEncodingTiming } from "@idhazh/text-encoder/search-vectors";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { DigestRunFragmentSchema } from "../../../packages/common-contracts/src/schemas/digest-run-fragment.schema";
import { deriveUrlKey } from "../../../packages/common-contracts/src/schemas/primitives";
import { serializeRunManifest } from "../../../packages/common-contracts/src/serialize-run-manifest";
import type { AdmittedDigestInput } from "./admit-digest-input";
import { assembleDigestDay } from "./assemble-digest-day";
import type { AssembleDigestDayInput } from "./digest-day-assembly.types";
import { buildDayMetrics } from "./build-day-metrics";
import { buildDigestRunManifest } from "./build-digest-run-manifest";
import { buildDigestRunRecord, type DigestRunRecordSettings } from "./build-digest-run-record";
import { buildMonthSearchIndex } from "./build-month-search-index";
import type { SearchDay } from "./build-month-search-index";
import { prepareDigestSearch } from "./encode-digest-search-vectors";
import { measureDigestPayloadInventory, type DigestPayloadInventoryBase } from "./measure-digest-payload-inventory";
import { superviseDigestSearch } from "./supervise-digest-search";
import type { MetricsRow } from "./aggregate-day-metrics";
import type { ConfiguredSearchEncoder } from "./pack-digest-vectors";

type AssemblySettings = Omit<AssembleDigestDayInput,
  "workers" | "existingDay" | "acceptedFragments" | "publishedUrlKeys"
  | "embeddings">;
export interface PublishDigestDayInput {
  admission: AdmittedDigestInput;
  base: {
    day: unknown | null;
    fragments: readonly unknown[];
    manifest: unknown | null;
    publishedUrlKeys: ReadonlySet<string>;
    monthDays: readonly SearchDay[];
    chartPaths: ReadonlySet<string>;
    scoreRows: readonly MetricsRow[];
    healthRows: readonly MetricsRow[];
  };
  assembly: AssemblySettings;
  search: {
    root: string;
    run: ServerRun;
    operation: OperationMetadata;
    encoder: ConfiguredSearchEncoder;
    observe?: (timing: SearchEncodingTiming) => void;
  } | null;
  manifest: {
    runner: string;
    settings: DigestRunRecordSettings;
    inventory: DigestPayloadInventoryBase;
    previousJson?: string;
    sameStoryFloorApplied?: number | null;
  };
  signal: AbortSignal;
}

/**
 * Prepare the day and its directly derived projections. The caller owns staging,
 * the console and inventory updates, validation, and delivery.
 */
export async function publishDigestDay(input: PublishDigestDayInput) {
  input.signal.throwIfAborted();
  const { admission, base } = input;
  const assemblyInput: AssembleDigestDayInput = {
    ...input.assembly,
    workers: admission.workers,
    existingDay: base.day,
    acceptedFragments: base.fragments,
    publishedUrlKeys: base.publishedUrlKeys,
  };
  const previous = base.day === null ? null : DigestDaySchema.parse(base.day);
  if (previous !== null && previous.date !== admission.workers.selection.date) {
    throw new Error("Base edition belongs to another digest date");
  }
  const predatesFragments = previous?.runs.some(run => run.run_id === null) ?? false;
  const accepted = base.fragments.map(fragment => DigestRunFragmentSchema.parse(fragment));
  if (accepted.some(fragment => fragment.date !== admission.workers.selection.date)) {
    throw new Error("Accepted fragment belongs to another digest date");
  }
  if (new Set(accepted.map(fragment => fragment.run_id)).size !== accepted.length) {
    throw new Error("Base fragments repeat a run identity");
  }
  const legacyKeys = new Set(base.publishedUrlKeys);
  if (predatesFragments && previous !== null) {
    for (const item of previous.items) legacyKeys.add(deriveUrlKey(item.source_url));
  }
  function assemble(embeddings?: AssembleDigestDayInput["embeddings"]) {
    const resolved = embeddings === undefined ? assemblyInput : { ...assemblyInput, embeddings };
    if (!predatesFragments || previous === null) return assembleDigestDay(resolved);
    const result = assembleDigestDay({
      ...resolved, existingDay: null, acceptedFragments: [], publishedUrlKeys: legacyKeys,
      projectedStoryFields: {}, leads: [],
    });
    if (result.changed && accepted.some(fragment => fragment.run_id === result.runId)) {
      throw new Error("The current run already has an accepted fragment");
    }
    return { ...result, itemsPublished: 0, day: previous, dayJson: null, chartWrites: [] };
  }
  const draft = assemble();
  if (!draft.changed) {
    return { assembly: draft, search: null, manifest: null, manifestJson: null, metrics: null, index: null };
  }
  if (draft.day === null || draft.fragment === null) {
    throw new Error("Changed assembly must contain a day and fragment");
  }
  if (!predatesFragments && base.day !== null) {
    if (previous === null) throw new Error("Base day is missing");
    const runIds = new Set(accepted.map(fragment => fragment.run_id));
    if (runIds.size !== accepted.length || runIds.has(draft.runId)
      || previous.runs.some(run => run.run_id === null || !runIds.has(run.run_id))
      || accepted.some(fragment => !previous.runs.some(run => run.run_id === fragment.run_id))) {
      throw new Error("Base fragments do not match the edition's accepted runs");
    }
    const itemIds = new Set(accepted.flatMap(fragment => fragment.items.map(item => item.item_id)));
    if (previous.items.some(item => !itemIds.has(item.item_id))) {
      throw new Error("Base fragments do not contain the edition's published items");
    }
  }
  if (!predatesFragments) {
    const projections = input.assembly.projectedStoryFields;
    if (projections === undefined || input.assembly.leads === undefined
      || draft.day.items.some(item => !Object.hasOwn(projections, item.item_id))
      || Object.keys(projections).some(id => !draft.day!.items.some(item => item.item_id === id))) {
      throw new Error("Story projection must cover every assembled item");
    }
  }
  if (input.search === null) throw new Error("Search configuration and run evidence are required");

  const retained = input.assembly.retainedFragment == null ? null : draft.fragment;
  const searchInput = {
    root: input.search.root,
    date: draft.date,
    items: draft.fragment.items,
    retained,
    operation: input.search.operation,
    signal: input.signal,
    ...(input.search.observe === undefined ? {} : { observe: input.search.observe }),
  };
  const preparedSearch = await prepareDigestSearch(searchInput);
  if (preparedSearch.modelId !== input.search.encoder.model_id) {
    throw new Error("Search index encoder differs from the committed model configuration");
  }
  let search;
  if (preparedSearch.status !== null) {
    search = {
      embeddings: preparedSearch.embeddings,
      status: preparedSearch.status,
      skippedItemIds: preparedSearch.selection.skippedItemIds,
    };
  } else {
    search = await superviseDigestSearch({ ...searchInput, run: input.search.run });
  }
  const finalAssembly = assemble(search.embeddings);
  const day = DigestDaySchema.parse(finalAssembly.day);
  const referencedCharts = new Set(day.items.flatMap(item =>
    item.same_story_as === null && item.visual?.kind === "chart" && item.visual.state === "rendered"
      ? [item.visual.data_path] : [],
  ));
  const assembly = {
    ...finalAssembly,
    chartWrites: finalAssembly.chartWrites.filter(write =>
      referencedCharts.has(write.path) && !base.chartPaths.has(write.path)),
  };
  const manifest = buildDigestRunManifest({
    assembly,
    previous: base.manifest,
    record: buildDigestRunRecord({
      admission, settings: input.manifest.settings, runner: input.manifest.runner,
      completedAt: input.assembly.completedAt, sameStoryFloorApplied: input.manifest.sameStoryFloorApplied ?? null,
      inventory: measureDigestPayloadInventory({
        base: input.manifest.inventory, day, dayJson: assembly.dayJson, chartWrites: assembly.chartWrites,
      }),
    }),
    decisions: admission.workers.items.flatMap(item => item.visual === null ? [] : [item.visual]),
  });
  const manifestJson = serializeRunManifest(manifest, {
    ...(input.manifest.previousJson === undefined ? {} : { retainedJson: input.manifest.previousJson }),
    modelConfigJson: input.manifest.settings.modelConfigJson,
  });
  const metrics = buildDayMetrics({
    date: day.date, day, manifest, scoreRows: base.scoreRows, healthRows: base.healthRows,
  });
  const month = day.date.slice(0, 7);
  if (base.monthDays.some(candidate => candidate.date === day.date)) {
    throw new Error("Month base must not contain the day being rebuilt");
  }
  const searchDay: SearchDay = {
    date: day.date,
    items: day.items.map(item => ({
      item_id: item.item_id, title: item.title, vertical: item.vertical ?? null,
    })),
    embeddings: day.embeddings,
  };
  const index = buildMonthSearchIndex(month, [...base.monthDays, searchDay], input.search.encoder);
  return { assembly, search, manifest, manifestJson, metrics, index };
}
