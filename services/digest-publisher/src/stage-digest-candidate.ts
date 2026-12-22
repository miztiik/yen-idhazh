/** How is one native digest candidate staged and authorized against its exact base? */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { parseLedgerCatalog } from "../../../packages/common-contracts/src/ledger-catalog";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { DigestRunFragmentSchema } from "../../../packages/common-contracts/src/schemas/digest-run-fragment.schema";
import { RunManifestSchema } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import { DayMetricsSchema, serializeDayMetrics } from "../../../packages/common-contracts/src/schemas/day-metrics.schema";
import { VisualDataSchema } from "../../../packages/common-contracts/src/schemas/visual-data.schema";
import { DigestItemIdSchema } from "../../../packages/common-contracts/src/schemas/primitives";
import { serializeDigestDay, serializeDigestRunFragment } from "../../../backend/digest-publication/src/serialize-digest-artifacts";
import { serializeMonthSearchIndex } from "../../../backend/digest-publication/src/build-month-search-index";
import { expectedDigestChartPath } from "../../../backend/digest-publication/src/digest-chart-path";
import {
  recordDigestDayInventory, recordDigestMonthInventory,
} from "../../../backend/digest-publication/src/record-digest-inventory";
import type { publishDigestDay } from "../../../backend/digest-publication/src/publish-digest-day";
import { PublisherBaseGit } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";
import type {
  PublisherBaseSnapshot, PublisherNamedFile, PublisherPermissions, PublisherWrite,
} from "./publisher-base-snapshot";

type Candidate = Awaited<ReturnType<typeof publishDigestDay>>;
const registrationsIssued = new WeakSet<object>();
const registrationBrand: unique symbol = Symbol("digest-staging-registrations");
export type DigestStagingRegistrations = Readonly<{
  [registrationBrand]: true;
  repository: string;
  revision: string;
  fragmentsPrefix: string;
  fragmentsActive: boolean;
  metricsPrefix: string;
  metricsActive: boolean;
}>;
export type DigestCandidateStaging = {
  baseCommit: string;
  writes: PublisherWrite[];
  deletions: string[];
  permissions: PublisherPermissions;
  inventory: { path: string; baseline: PublisherNamedFile } | null;
};
const registrySuffix = z.object({
  families: z.array(z.object({
    name: z.string(), ledgers: z.array(z.object({ name: z.string(), suffix: z.string().nullable() })),
  })),
});

/** Bind the ledger registrations to the startup-authorized checked-out commit. */
export async function readDigestStagingRegistrations(input: {
  repository: string;
  revision: string;
  control: PublisherBaseControl;
  limits: PublisherBaseLimits;
}): Promise<DigestStagingRegistrations> {
  const git = await PublisherBaseGit.fromCheckedOutCommit(input.repository, input.revision, input.control, input.limits);
  const entry = await git.entry("config/ledgers.json");
  if (entry === null) throw new Error("Trusted revision has no ledger registry");
  const registry = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await git.read(entry))) as unknown;
  const catalog = parseLedgerCatalog(registry);
  const fragments = catalog.require("digest-fragments");
  const fragmentFamily = catalog.families.find(entry => entry.ledgers.includes(fragments));
  const metrics = catalog.require("day-metrics");
  const family = catalog.families.find(entry => entry.name === "day-metrics");
  const suffix = registrySuffix.parse(registry).families.find(entry => entry.name === "day-metrics")
    ?.ledgers.find(entry => entry.name === "day-metrics")?.suffix;
  if (fragments.grain !== "tree" || !fragmentFamily || metrics.grain !== "day" || suffix !== ".json" || !family) {
    throw new Error("Digest projection ledger registration is invalid");
  }
  const result: DigestStagingRegistrations = Object.freeze({
    [registrationBrand]: true as const,
    repository: git.repository,
    revision: git.commit,
    fragmentsPrefix: fragments.prefix,
    fragmentsActive: fragmentFamily.lifecycle_status === "active",
    metricsPrefix: metrics.prefix,
    metricsActive: family.lifecycle_status === "active",
  });
  registrationsIssued.add(result);
  return result;
}

/** Reconcile the returned inventory write against its baseline after other projections update it. */
export async function stageDigestCandidate(input: {
  snapshot: PublisherBaseSnapshot;
  candidate: Candidate;
  registrations: DigestStagingRegistrations;
  signal: AbortSignal;
}): Promise<DigestCandidateStaging> {
  const { snapshot, candidate, registrations, signal } = input;
  signal.throwIfAborted();
  if (!registrationsIssued.has(registrations)) throw new Error("Digest registrations were not read from trusted startup");
  if (registrations.repository !== snapshot.repositoryRoot) throw new Error("Digest registrations belong to another repository");
  const assembly = candidate.assembly;
  if (!assembly.changed) {
    if (assembly.fragment !== null || assembly.dayJson !== null || assembly.fragmentJson !== null
      || assembly.chartWrites.length !== 0 || candidate.manifest !== null || candidate.manifestJson !== null
      || candidate.metrics !== null || candidate.index !== null) {
      throw new Error("Unchanged candidate carries publication outputs");
    }
    return {
      baseCommit: snapshot.baseCommit,
      writes: [],
      deletions: [],
      permissions: { add: [], replace: [], delete: [] },
      inventory: null,
    };
  }
  if (!registrations.fragmentsActive) throw new Error("Cannot publish a changed digest while its fragment ledger is inactive");
  const day = DigestDaySchema.parse(assembly.day);
  const fragment = DigestRunFragmentSchema.parse(assembly.fragment);
  const manifest = RunManifestSchema.parse(candidate.manifest);
  const dayMetrics = DayMetricsSchema.parse(candidate.metrics);
  if (candidate.metrics === null || candidate.index === null || candidate.manifestJson === null || day.date !== assembly.date
    || fragment.date !== day.date || fragment.run_id !== assembly.runId || manifest.date !== day.date
    || manifest.runs.at(-1)?.run_id !== fragment.run_id
    || dayMetrics.date !== day.date || dayMetrics.runs !== manifest.runs.length
    || dayMetrics.revision !== manifest.runs.at(-1)?.n
    || candidate.index.index.month !== day.date.slice(0, 7)
    || !isDeepStrictEqual(RunManifestSchema.parse(JSON.parse(candidate.manifestJson)), manifest)
    || assembly.fragmentJson !== serializeDigestRunFragment(fragment)
    || (assembly.dayJson !== null && assembly.dayJson !== serializeDigestDay(day))) {
    throw new Error("Candidate outputs do not agree on their identity");
  }
  const partition = day.date.replaceAll("-", "/");
  const publicRoot = "frontend/public";
  const dayPath = `${publicRoot}/digest/${partition}/digest.json`;
  const manifestPath = `${publicRoot}/digest/${partition}/run.json`;
  const fragmentPath = `state/${registrations.fragmentsPrefix}/${partition}/${fragment.run_id}.json`;
  const metricsPath = `state/${registrations.metricsPrefix}/${partition}.json`;
  const month = day.date.slice(0, 7);
  const indexPath = `${publicRoot}/assist/index/${month}.json`;
  const vectorPath = `${publicRoot}/assist/index/${month}.bin`;
  const inventoryPath = `${publicRoot}/publication.json`;
  const heldPaths = [`${publicRoot}/console/band.json`, `${publicRoot}/source-health.json`];
  const chartPaths = day.items.flatMap(item => {
    if (item.visual?.data_path == null) return [];
    const expected = expectedDigestChartPath(day.date, item.item_id);
    if (item.visual.data_path !== expected) throw new Error("Day chart path differs from item identity");
    return [`${publicRoot}/${expected}`];
  });
  if (new Set(chartPaths).size !== chartPaths.length) throw new Error("Day repeats a chart path");
  const dayDirectory = `${publicRoot}/digest/${partition}`;
  const dayEntries = await snapshot.listDayEntries(dayDirectory);
  const baseCharts = dayEntries.filter(entry => {
    const name = entry.path.slice(dayDirectory.length + 1);
    return name.endsWith(".json") && DigestItemIdSchema.safeParse(name.slice(0, -5)).success;
  }).map(entry => entry.path);
  const paths = [dayPath, manifestPath, fragmentPath, metricsPath, indexPath, vectorPath,
    inventoryPath, ...heldPaths, ...new Set([...chartPaths, ...baseCharts])];
  const base = await snapshot.readNamed(paths);
  if (base.get(inventoryPath) == null) throw new Error("Publication inventory is absent from the base");
  if (base.get(fragmentPath) != null) throw new Error("Immutable fragment already exists");
  const payloads = new Map<string, Uint8Array>();
  for (const path of baseCharts) {
    const file = base.get(path);
    if (file == null) throw new Error("Base chart disappeared from its fixed revision");
    payloads.set(path, file.bytes);
  }
  const addPaths = new Set([fragmentPath]);
  const chartWrites = new Map(assembly.chartWrites.map(write => [`${publicRoot}/${write.path}`, write.bytes]));
  if (chartWrites.size !== assembly.chartWrites.length
    || [...chartWrites.keys()].some(path => !chartPaths.includes(path))) {
    throw new Error("Candidate charts do not match the day");
  }
  for (const path of chartPaths) {
    const existing = base.get(path);
    const created = chartWrites.get(path);
    if (existing != null && created !== undefined) throw new Error("Existing charts cannot be replaced");
    const bytes = existing?.bytes ?? created;
    if (bytes === undefined) throw new Error("Day references a missing chart");
    const parsed = VisualDataSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    if (`${publicRoot}/${expectedDigestChartPath(day.date, parsed.item_id)}` !== path) {
      throw new Error("Chart data differs from item identity");
    }
    payloads.set(path, bytes);
    if (existing == null) addPaths.add(path);
  }
  if (assembly.dayJson === null) {
    const original = base.get(dayPath);
    if (original == null || !isDeepStrictEqual(DigestDaySchema.parse(JSON.parse(original.bytes.toString("utf8"))), day)) {
      throw new Error("Unchanged day does not match the base");
    }
    payloads.set(dayPath, original.bytes);
  } else payloads.set(dayPath, Buffer.from(assembly.dayJson));
  payloads.set(manifestPath, Buffer.from(candidate.manifestJson));
  payloads.set(fragmentPath, Buffer.from(assembly.fragmentJson!));
  payloads.set(indexPath, Buffer.from(serializeMonthSearchIndex(candidate.index.index)));
  payloads.set(vectorPath, candidate.index.vectors);
  if (registrations.metricsActive) payloads.set(metricsPath, Buffer.from(serializeDayMetrics(dayMetrics)));
  for (const path of [inventoryPath, ...heldPaths]) {
    const file = base.get(path);
    if (file != null) payloads.set(path, file.bytes);
  }
  for (const [path, bytes] of payloads) {
    signal.throwIfAborted();
    const target = join(snapshot.outputRoot, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes, { flag: "wx", signal });
  }
  const stagedPublic = join(snapshot.outputRoot, "frontend", "public");
  await recordDigestDayInventory(stagedPublic, day);
  await recordDigestMonthInventory(stagedPublic, month);
  payloads.set(inventoryPath, await readFile(join(snapshot.outputRoot, ...inventoryPath.split("/"))));

  const replacePaths = [dayPath, manifestPath, indexPath, vectorPath, inventoryPath,
    ...(registrations.metricsActive ? [metricsPath] : [])];
  const permissions = { add: [...addPaths], replace: replacePaths, delete: [] as string[] };
  const writes: PublisherWrite[] = [];
  for (const path of [...addPaths, ...replacePaths]) {
    const bytes = payloads.get(path);
    if (bytes === undefined) throw new Error("Authorized candidate output is missing");
    const old = base.get(path);
    if (old != null && Buffer.from(bytes).equals(old.bytes)) continue;
    writes.push({ kind: addPaths.has(path) ? "add" : "replace", path, sourcePath: path });
  }
  signal.throwIfAborted();
  return {
    baseCommit: snapshot.baseCommit, writes, deletions: [], permissions,
    inventory: { path: inventoryPath, baseline: base.get(inventoryPath)! },
  };
}
