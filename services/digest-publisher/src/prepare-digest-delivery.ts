/** How are one candidate's named projections sealed into one exact-base batch? */
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { PreparedDeliveryBatchSchema } from "@idhazh/data-delivery";
import { createPublisherReceipt } from "./create-publisher-receipt";
import { upsertPublicationStateEntries } from "./upsert-publication-state-entries";
import { namedPath } from "./publisher-base-git";
import type { PublisherBaseSnapshot, PublisherWrite } from "./publisher-base-snapshot";
import type { DigestCandidateStaging } from "./stage-digest-candidate";
import type { CorpusStage } from "./stage-digest-corpus";
import type { stageDigestConsole } from "./stage-digest-console";
import type { stageDigestObservations } from "./stage-digest-observations";
import type { stageDigestRunShards } from "./stage-digest-run-shards";
import type { stageDigestSourceHealth } from "./stage-digest-source-health";
import type { stagePublishedEvidence } from "./stage-published-evidence";
import type { stageStoryClustersEvidence } from "./stage-story-clusters-evidence";
import type { stageTopStoriesObservations } from "./stage-top-stories-observations";

type ConsoleStage = Awaited<ReturnType<typeof stageDigestConsole>>;
type SourceHealthStage = Awaited<ReturnType<typeof stageDigestSourceHealth>>;
type ObservationStage = Awaited<ReturnType<typeof stageDigestObservations>>;
type RunShardsStage = Awaited<ReturnType<typeof stageDigestRunShards>>;
type PublishedStage = Awaited<ReturnType<typeof stagePublishedEvidence>>;
type StoryStage = Awaited<ReturnType<typeof stageStoryClustersEvidence>>;
type TopStoriesStage = Awaited<ReturnType<typeof stageTopStoriesObservations>>;

export async function prepareDigestDelivery(input: {
  snapshot: PublisherBaseSnapshot;
  candidate: DigestCandidateStaging;
  observations: ObservationStage;
  runShards: RunShardsStage;
  published: PublishedStage;
  story: StoryStage;
  topStories: TopStoriesStage;
  console: ConsoleStage;
  sourceHealth: SourceHealthStage;
  corpus?: CorpusStage | null;
  writer: WriterIdentity;
  /** Work evidence already confirmed on main, by state-relative path to byte count. */
  landedEvidence?: Readonly<Record<string, number>>;
  signal: AbortSignal;
}) {
  const { snapshot, candidate, observations, runShards, published, story, topStories, signal } = input;
  signal.throwIfAborted();
  if (candidate.baseCommit !== snapshot.baseCommit || observations.consoleInputs.baseCommit !== snapshot.baseCommit
    || published.baseCommit !== snapshot.baseCommit || story.baseCommit !== snapshot.baseCommit
    || topStories.baseCommit !== snapshot.baseCommit
    || runShards.baseCommit !== snapshot.baseCommit
    || candidate.inventory === null) {
    throw new Error("Digest delivery stages must share one changed base");
  }
  const inventory = candidate.inventory;
  if (inventory.path !== "frontend/public/publication.json") throw new Error("Digest inventory path is invalid");
  const sizes: Record<string, number> = {};
  const ledgerStages = [observations, runShards, published, story, topStories];
  const ledgerWrites = ledgerStages.flatMap(stage => stage.writes);
  for (const write of ledgerWrites) {
    signal.throwIfAborted();
    namedPath(write.path);
    namedPath(write.sourcePath);
    if (write.kind !== "add" || !write.path.startsWith("state/") || write.sourcePath !== write.path) {
      throw new Error("Digest observation must be an immutable named state file");
    }
    const info = await stat(join(snapshot.outputRoot, ...write.sourcePath.split("/")));
    if (!info.isFile() || !Number.isSafeInteger(info.size) || info.size < 0) {
      throw new Error("Digest observation size is invalid");
    }
    sizes[write.path.slice("state/".length)] = info.size;
  }
  Object.assign(sizes, input.landedEvidence);
  const path = join(snapshot.outputRoot, ...inventory.path.split("/"));
  const inventoryBytes = upsertPublicationStateEntries(await readFile(path, "utf8"), sizes);
  await writeFile(path, inventoryBytes, { signal });
  const writes: PublisherWrite[] = [
    ...candidate.writes.filter(write => write.path !== inventory.path),
    ...ledgerWrites,
    ...input.sourceHealth.writes,
    ...input.console.writes,
  ];
  if (!inventoryBytes.equals(inventory.baseline.bytes)) {
    writes.push({ kind: "replace", path: inventory.path, sourcePath: inventory.path });
  }
  const outputStages = [candidate, ...ledgerStages, input.sourceHealth, input.console];
  const permissions = {
    add: outputStages.flatMap(stage => stage.permissions.add),
    replace: outputStages.flatMap(stage => stage.permissions.replace),
    delete: outputStages.flatMap(stage => stage.permissions.delete),
  };
  const required = await snapshot.prepare({ writes, deletions: candidate.deletions, permissions });
  const confirmationPaths = required.operations.map(operation => operation.path);
  const corpus = confirmationPaths.length === 0 ? null : input.corpus;
  if (corpus && corpus.batch.base_commit !== required.base_commit) {
    throw new Error("Optional corpus and digest delivery must share one base");
  }
  const batch = corpus ? PreparedDeliveryBatchSchema.parse({
    base_commit: required.base_commit, operations: [...required.operations, ...corpus.batch.operations],
  }) : required;
  signal.throwIfAborted();
  return {
    batch, receipt: createPublisherReceipt({ writer: input.writer, batch }), confirmationPaths,
    permissions: corpus ? {
      add: [...permissions.add, ...corpus.permissions.add],
      replace: [...permissions.replace, ...corpus.permissions.replace],
      delete: [...permissions.delete, ...corpus.permissions.delete],
    } : permissions,
  };
}
