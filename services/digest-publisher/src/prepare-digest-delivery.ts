/** How are one candidate's named projections sealed into one exact-base batch? */
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { createPublisherReceipt } from "./create-publisher-receipt";
import { upsertPublicationStateEntries } from "./deliver-work-receipts";
import { namedPath } from "./publisher-base-git";
import type { PublisherBaseSnapshot, PublisherWrite } from "./publisher-base-snapshot";
import type { DigestCandidateStaging } from "./stage-digest-candidate";
import type { stageDigestConsole } from "./stage-digest-console";
import type { stageDigestObservations } from "./stage-digest-observations";
import type { stagePublishedEvidence } from "./stage-published-evidence";
import type { stageStoryClustersEvidence } from "./stage-story-clusters-evidence";
import type { stageTopStoriesObservations } from "./stage-top-stories-observations";

type ConsoleStage = Awaited<ReturnType<typeof stageDigestConsole>>;
type ObservationStage = Awaited<ReturnType<typeof stageDigestObservations>>;
type PublishedStage = Awaited<ReturnType<typeof stagePublishedEvidence>>;
type StoryStage = Awaited<ReturnType<typeof stageStoryClustersEvidence>>;
type TopStoriesStage = Awaited<ReturnType<typeof stageTopStoriesObservations>>;

export async function prepareDigestDelivery(input: {
  snapshot: PublisherBaseSnapshot;
  candidate: DigestCandidateStaging;
  observations: ObservationStage;
  published: PublishedStage;
  story: StoryStage;
  topStories: TopStoriesStage;
  console: ConsoleStage;
  writer: WriterIdentity;
  signal: AbortSignal;
}) {
  const { snapshot, candidate, observations, published, story, topStories, signal } = input;
  signal.throwIfAborted();
  if (candidate.baseCommit !== snapshot.baseCommit || observations.consoleInputs.baseCommit !== snapshot.baseCommit
    || published.baseCommit !== snapshot.baseCommit || story.baseCommit !== snapshot.baseCommit
    || topStories.baseCommit !== snapshot.baseCommit
    || candidate.inventory === null) {
    throw new Error("Digest delivery stages must share one changed base");
  }
  const inventory = candidate.inventory;
  if (inventory.path !== "frontend/public/publication.json") throw new Error("Digest inventory path is invalid");
  const sizes: Record<string, number> = {};
  for (const write of [...observations.writes, ...published.writes, ...story.writes, ...topStories.writes]) {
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
  const path = join(snapshot.outputRoot, ...inventory.path.split("/"));
  const inventoryBytes = upsertPublicationStateEntries(await readFile(path, "utf8"), sizes);
  await writeFile(path, inventoryBytes, { signal });
  const writes: PublisherWrite[] = [
    ...candidate.writes.filter(write => write.path !== inventory.path),
    ...observations.writes,
    ...published.writes,
    ...story.writes,
    ...topStories.writes,
    ...input.console.writes,
  ];
  if (!inventoryBytes.equals(inventory.baseline.bytes)) {
    writes.push({ kind: "replace", path: inventory.path, sourcePath: inventory.path });
  }
  const permissions = {
    add: [...candidate.permissions.add, ...observations.permissions.add, ...published.permissions.add, ...story.permissions.add, ...topStories.permissions.add, ...input.console.permissions.add],
    replace: [...candidate.permissions.replace, ...observations.permissions.replace, ...published.permissions.replace, ...story.permissions.replace, ...topStories.permissions.replace, ...input.console.permissions.replace],
    delete: [...candidate.permissions.delete, ...observations.permissions.delete, ...published.permissions.delete, ...story.permissions.delete, ...topStories.permissions.delete, ...input.console.permissions.delete],
  };
  const batch = await snapshot.prepare({ writes, deletions: candidate.deletions, permissions });
  signal.throwIfAborted();
  return { batch, receipt: createPublisherReceipt({ writer: input.writer, batch }), permissions };
}
