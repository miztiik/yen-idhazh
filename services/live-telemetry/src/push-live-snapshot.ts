/** How is the live branch read, guarded and replaced with a single parentless commit? */
import { rm } from "node:fs/promises";
import { gitText } from "./run-git";
import type { GitRun } from "./run-git";

export const LIVE_REMOTE = "origin";

export class RefusedBranchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefusedBranchError";
  }
}

async function remoteDefaultBranch(git: GitRun): Promise<string | null> {
  for (const line of (await gitText(git, ["ls-remote", "--symref", LIVE_REMOTE, "HEAD"])).split("\n")) {
    const [target, name] = line.split("\t");
    if (name?.trim() === "HEAD" && target?.startsWith("ref: refs/heads/")) return target.slice("ref: refs/heads/".length).trim();
  }
  return null;
}

/** The snapshot force-pushes, so it may never name `main`, the default branch or a full ref. */
export async function validateLiveBranch(git: GitRun, branch: string): Promise<void> {
  if (branch === "" || branch.toLowerCase() === "main" || branch.startsWith("refs/")) {
    throw new RefusedBranchError("live telemetry refuses a protected or malformed branch");
  }
  if (branch === await remoteDefaultBranch(git)) {
    throw new RefusedBranchError("live telemetry refuses the remote default branch");
  }
}

export async function readRemoteTip(git: GitRun, branch: string): Promise<string | null> {
  const ref = `refs/heads/${branch}`;
  for (const line of (await gitText(git, ["ls-remote", "--heads", LIVE_REMOTE, ref])).split("\n")) {
    const [commit, name] = line.split("\t");
    if (name?.trim() === ref) return commit!.trim();
  }
  return null;
}

export async function fetchLiveTip(git: GitRun, branch: string): Promise<void> {
  await gitText(git, ["fetch", "--quiet", "--no-tags", LIVE_REMOTE, `refs/heads/${branch}`]);
}

export async function pushLiveSnapshot(git: GitRun, input: {
  branch: string;
  previousTip: string | null;
  /** A file written by this build, or an object the branch already holds. */
  entries: readonly Readonly<{ path: string } & ({ source: string } | { object: string })>[];
  message: string;
  committer: Readonly<{ name: string; email: string }>;
  instant: Date;
  /** A private index outside the checkout; the caller's index is never touched. */
  indexFile: string;
}): Promise<Readonly<{ tree: string; commit: string }>> {
  const entries = [...input.entries].sort((left, right) => left.path < right.path ? -1 : 1);
  const written = entries.flatMap(entry => "source" in entry ? [entry] : []);
  const objects = (await gitText(git, ["hash-object", "-w", "--no-filters", "--stdin-paths"], {
    input: written.map(entry => `${entry.source}\n`).join(""),
  })).split("\n").filter(line => line !== "");
  if (objects.length !== written.length) throw new Error("Git named a different number of objects than were written");
  const stored = new Map(written.map((entry, at) => [entry.path, objects[at]!]));

  const privateIndex = ["-c", "core.sparseCheckout=false", "-c", "index.sparse=false"];
  const env = { GIT_INDEX_FILE: input.indexFile };
  let tree: string;
  try {
    await gitText(git, [...privateIndex, "update-index", "-z", "--index-info"], {
      env, input: entries.map(entry => `100644 ${"object" in entry ? entry.object : stored.get(entry.path)}\t${entry.path}\0`).join(""),
    });
    tree = (await gitText(git, [...privateIndex, "write-tree"], { env })).trim();
  } finally {
    await rm(input.indexFile, { force: true });
  }
  const date = `${Math.floor(input.instant.getTime() / 1000)} +0000`;
  const commit = (await gitText(git, ["commit-tree", tree, "-m", input.message], {
    env: {
      GIT_AUTHOR_NAME: input.committer.name, GIT_AUTHOR_EMAIL: input.committer.email, GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: input.committer.name, GIT_COMMITTER_EMAIL: input.committer.email, GIT_COMMITTER_DATE: date,
    },
  })).trim();
  await gitText(git, [
    "push", "--no-thin", `--force-with-lease=refs/heads/${input.branch}:${input.previousTip ?? ""}`,
    LIVE_REMOTE, `${commit}:refs/heads/${input.branch}`,
  ]);
  return { tree, commit };
}
