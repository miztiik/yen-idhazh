/** How does an owned listener turn private startup controls into Publisher authority? */
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { readDigestSelection } from "@idhazh/common-contracts";
import { preparePublisherAuthority } from "./prepare-publisher-authority";
import { checkControl } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";
import { PublisherStartupSchema, readPublisherApiIdentity } from "./read-publisher-startup";
import type { PublisherStartup } from "./read-publisher-startup";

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
  const workspace = resolve(authority.repository, ...startup.workspace.split("/"));
  const workspaceInfo = await lstat(workspace);
  const varInfo = await lstat(resolve(authority.repository, "backend", "var"));
  const privateRoot = await realpath(resolve(authority.repository, "backend", "var"));
  const actual = await realpath(workspace);
  const inside = relative(privateRoot, actual);
  if (!varInfo.isDirectory() || varInfo.isSymbolicLink()
    || !workspaceInfo.isDirectory() || workspaceInfo.isSymbolicLink()
    || inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error("Publisher workspace must be a private directory");
  }
  const retainedRepository = startup.actions === undefined
    ? undefined : await authority.retainedRepository(startup.actions, input.control);
  let currentSelection;
  let currentArtifactRoot: string | undefined;
  if (startup.current !== undefined) {
    checkControl(input.control);
    const artifactRoot = isAbsolute(startup.current.artifactRoot)
      ? startup.current.artifactRoot : resolve(input.root, startup.current.artifactRoot);
    const artifactInfo = await lstat(artifactRoot);
    const actualArtifactRoot = await realpath(artifactRoot);
    const artifactWithin = relative(actual, actualArtifactRoot);
    if (!artifactInfo.isDirectory() || artifactInfo.isSymbolicLink()
      || artifactWithin === ".." || artifactWithin.startsWith(`..${sep}`) || isAbsolute(artifactWithin)) {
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
    startup, authority, workspace: actual, retainedRepository, currentSelection, currentArtifactRoot,
    identity: readPublisherApiIdentity(startup, input.pid),
  };
}
