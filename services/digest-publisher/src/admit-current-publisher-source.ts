/** How does the Publisher admit the trusted current run's separate worker shards? */
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import type { preparePublisherStartup } from "./prepare-publisher-startup";
import type { readDigestIntakeSettings } from "./read-digest-intake-settings";
import { readCurrentDigestShards } from "./read-current-digest-shards";

export async function admitCurrentPublisherSource(input: {
  prepared: Awaited<ReturnType<typeof preparePublisherStartup>>;
  limits: Awaited<ReturnType<typeof readDigestIntakeSettings>>["work"];
  signal: AbortSignal;
}) {
  const { startup, currentSelection, currentArtifactRoot, authority } = input.prepared;
  if (startup.current === undefined || currentSelection === undefined || currentArtifactRoot === undefined) {
    throw new Error("Publisher startup has no current source");
  }
  if (!startup.writesAllowed) throw new Error("Publisher startup does not permit writes");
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
