/** How does the Publisher admit one authenticated retained source attempt? */
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { WorkEvidenceSource } from "./admit-work-receipts";
import type { PublishDigestRequest } from "./declare-publisher-contracts";
import { restoreRetainedDigest } from "./download-retained-digest";
import type { preparePublisherStartup } from "./prepare-publisher-startup";
import type { readDigestIntakeSettings } from "./read-digest-intake-settings";
import { admitRestoredDigestInputs } from "./restore-digest-inputs";
import { checkControl } from "./publisher-base-git";
import type { PublisherBaseControl } from "./publisher-base-git";

export async function admitRetainedPublisherSource(input: {
  prepared: Awaited<ReturnType<typeof preparePublisherStartup>>;
  request: Extract<PublishDigestRequest, { source: "retained" }>;
  limits: Awaited<ReturnType<typeof readDigestIntakeSettings>>["retained"];
  control: PublisherBaseControl & { signal: AbortSignal };
}) {
  const { authority, startup, workspace, retainedRepository } = input.prepared;
  if (retainedRepository === undefined || startup.actions === undefined) {
    throw new Error("Publisher startup has no retained source authority");
  }
  if (input.request.mode === "publish" && !startup.writesAllowed) {
    throw new Error("Publisher startup does not permit writes");
  }
  const current = await authority.retainedRepository(startup.actions, input.control);
  if (current.hostname !== retainedRepository.hostname || current.repository !== retainedRepository.repository) {
    throw new Error("Retained source authority changed after Publisher startup");
  }
  const destination = join(workspace, `retained-digest-${randomUUID()}`);
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new Error("Publisher base deadline exhausted")), checkControl(input.control));
  let restored: Awaited<ReturnType<typeof restoreRetainedDigest>>;
  try {
    restored = await restoreRetainedDigest({
      ...current, sourceRunId: input.request.source_run_id,
      destination, limits: input.limits, signal: AbortSignal.any([input.control.signal, deadline.signal]),
    });
  } catch (error) {
    checkControl(input.control);
    throw error;
  } finally {
    clearTimeout(timer);
  }
  try {
    checkControl(input.control);
    const admission = admitRestoredDigestInputs(restored);
    const writer = authority.authorize(input.request, admission);
    return {
      admission, writer, directory: restored.directory,
      workEvidence: {
        receipts: restored.workReceipts,
        run: { runId: restored.selection.run_id, attempt: restored.source.attempt, date: restored.selection.date },
        revision: restored.source.revision,
      } satisfies WorkEvidenceSource,
      dispose: () => rm(destination, { recursive: true, force: true }),
    };
  } catch (error) {
    try { await rm(destination, { recursive: true, force: true }); }
    catch (cleanup) { throw new AggregateError([error, cleanup], "Retained admission and cleanup failed"); }
    throw error;
  }
}
