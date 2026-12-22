/** How does an owned listener turn private startup controls into Publisher authority? */
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { readDigestSelection } from "@idhazh/common-contracts";
import { preparePublisherAuthority } from "./prepare-publisher-authority";
import { checkControl } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";
import { readDigestActionsArtifacts } from "./read-digest-actions-artifacts";
import type { DigestArchiveLimits } from "./read-digest-actions-artifacts";
import { PublisherStartupSchema, readPublisherApiIdentity } from "./read-publisher-startup";
import type { PublisherStartup } from "./read-publisher-startup";
import type { DigestHandoffBinding } from "./resolve-digest-artifact-inputs";
import { isWithinPublisherDirectory, resolvePublisherEvidence } from "./resolve-publisher-workspace";

export async function preparePublisherStartup(input: {
  root: string;
  startup: PublisherStartup;
  pid: number;
  control: PublisherBaseControl;
  limits: PublisherBaseLimits;
}) {
  const startup = PublisherStartupSchema.parse(input.startup);
  const authority = await preparePublisherAuthority({
    repository: input.root,
    execution: {
      executionId: startup.run.run_id,
      attempt: startup.run.attempt,
      job: startup.job,
      revision: startup.revision,
      writesAllowed: startup.writesAllowed,
    },
    startupControl: input.control,
    limits: input.limits,
  });
  checkControl(input.control);
  const { workspace, directory } = await resolvePublisherEvidence(authority.repository, startup);
  const retainedRepository = startup.actions === undefined
    ? undefined : await authority.retainedRepository(startup.actions, input.control);
  const actionsIdentity = startup.actions;
  const defaultBranch = actionsIdentity?.defaultBranch;
  const openHandoffArtifacts = actionsIdentity === undefined || retainedRepository === undefined || defaultBranch === undefined
    ? undefined : async (
      sourceRunId: string, limits: DigestArchiveLimits, control: PublisherBaseControl & { signal: AbortSignal },
    ): Promise<DigestHandoffBinding> => {
      const current = await authority.retainedRepository(actionsIdentity, control);
      if (current.hostname !== retainedRepository.hostname || current.repository !== retainedRepository.repository) {
        throw new Error("Handoff source authority changed after Publisher startup");
      }
      return {
        repository: current.repository, defaultBranch,
        actions: readDigestActionsArtifacts({ ...current, sourceRunId, limits, signal: control.signal }),
      };
    };
  let currentSelection;
  let currentArtifactRoot: string | undefined;
  if (startup.current !== undefined) {
    checkControl(input.control);
    const artifactRoot = isAbsolute(startup.current.artifactRoot)
      ? startup.current.artifactRoot : resolve(input.root, startup.current.artifactRoot);
    const artifactInfo = await lstat(artifactRoot);
    const actualArtifactRoot = await realpath(artifactRoot);
    if (!artifactInfo.isDirectory() || artifactInfo.isSymbolicLink()
      || !isWithinPublisherDirectory(workspace, actualArtifactRoot)) {
      throw new Error("Current artifacts must be inside the private Publisher workspace");
    }
    currentArtifactRoot = actualArtifactRoot;
    const path = isAbsolute(startup.current.selectionPath)
      ? startup.current.selectionPath : resolve(input.root, startup.current.selectionPath);
    const before = await lstat(path);
    if (!before.isFile() || before.isSymbolicLink() || before.size > input.limits.maxFileBytes) {
      throw new Error("Current selection is not a bounded regular file");
    }
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const held = await file.stat();
      if (!held.isFile() || held.dev !== before.dev || held.ino !== before.ino || held.size !== before.size) {
        throw new Error("Current selection changed while opening");
      }
      const buffer = Buffer.alloc(held.size + 1);
      let length = 0;
      while (length < buffer.length) {
        checkControl(input.control);
        const part = await file.read(buffer, length, buffer.length - length, length);
        if (part.bytesRead === 0) break;
        length += part.bytesRead;
      }
      if (length !== held.size || (await file.stat()).size !== held.size) {
        throw new Error("Current selection changed while reading");
      }
      checkControl(input.control);
      currentSelection = readDigestSelection(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, length))),
        startup.current.dispatchCount);
      if (currentSelection.run_id !== `${currentSelection.date}-${startup.run.run_id}`
        || currentSelection.attempt !== startup.run.attempt || currentSelection.producer_sha !== startup.revision) {
        throw new Error("Current selection does not match the trusted execution");
      }
    } finally {
      await file.close();
    }
  }
  return {
    startup, authority, workspace, directory, retainedRepository, openHandoffArtifacts, currentSelection, currentArtifactRoot,
    identity: readPublisherApiIdentity(startup, input.pid),
  };
}
