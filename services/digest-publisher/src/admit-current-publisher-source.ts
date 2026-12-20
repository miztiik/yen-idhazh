/** How does the Publisher admit the trusted current run's separate worker shards? */
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import { downloadCurrentWorkerArchives } from "./download-current-worker-archives";
import type { preparePublisherStartup } from "./prepare-publisher-startup";
import type { readDigestIntakeSettings } from "./read-digest-intake-settings";
import { readCurrentDigestShards } from "./read-current-digest-shards";
import { stageCurrentWorkerArchives } from "./stage-current-worker-archives";

export async function admitCurrentPublisherSource(input: {
  prepared: Awaited<ReturnType<typeof preparePublisherStartup>>;
  limits: Awaited<ReturnType<typeof readDigestIntakeSettings>>["work"];
  archiveLimits?: Awaited<ReturnType<typeof readDigestIntakeSettings>>["retained"];
  signal: AbortSignal;
}) {
  const { startup, currentSelection, currentArtifactRoot, retainedRepository, authority } = input.prepared;
  if (startup.current === undefined || currentSelection === undefined || currentArtifactRoot === undefined) {
    throw new Error("Publisher startup has no current source");
  }
  if (!startup.writesAllowed) throw new Error("Publisher startup does not permit writes");
  if (retainedRepository !== undefined) {
    if (input.archiveLimits === undefined) throw new Error("Current ZIP input requires archive bounds");
    await stageCurrentWorkerArchives({
      archives: downloadCurrentWorkerArchives({
        ...retainedRepository, sourceRunId: startup.run.run_id, revision: startup.revision,
        dispatchCount: startup.current.dispatchCount, limits: input.archiveLimits, signal: input.signal,
      }),
      artifactRoot: currentArtifactRoot, selection: currentSelection,
      dispatchCount: startup.current.dispatchCount, limits: input.limits, signal: input.signal,
    });
  }
  const completedShards = await readCurrentDigestShards({
    artifactRoot: currentArtifactRoot,
    selection: currentSelection,
    dispatchCount: startup.current.dispatchCount,
    limits: input.limits,
    signal: input.signal,
  });
  const admission = admitDigestInput({
    source: { runId: startup.run.run_id, attempt: startup.run.attempt, revision: startup.revision },
    selection: currentSelection,
    dispatchCount: startup.current.dispatchCount,
    accountingDate: currentSelection.date,
    completedShards,
  });
  const writer = authority.authorize({ source: "current", mode: "publish" }, admission);
  return { admission, writer };
}
