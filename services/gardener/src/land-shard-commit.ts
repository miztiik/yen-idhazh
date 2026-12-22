/** How does one shard's completed work come to rest on main, and as which of the Gardener's words? */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import type { ShardLanding } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { landCompletedMainBatch } from "@idhazh/data-delivery";
import { checkShardOperations } from "./check-shard-operations";
import { containsPath } from "./decide-owned-folders";
import { decideShardClaims } from "./decide-shard-claims";
import type { ShardTask } from "./decide-shard-claims";
import { GardenerLandingError } from "./declare-gardener-landing";
import type { GardenerLanding } from "./declare-gardener-landing";
import { refuseLanding } from "./declare-landing-checks";
import type { LandingCheck } from "./declare-landing-checks";
import { nameRawScope } from "./name-control-evidence";
import type { LandingAuthority } from "./read-landing-authority";
import { readOperationBaselines } from "./read-operation-baselines";
import type { OperationBaseline } from "./read-operation-baselines";
import { createGitRunner } from "./run-git";
import { runWithoutLazyFetch } from "./run-without-lazy-fetch";
import { translateDeliveryResult } from "./translate-delivery-result";

// Git's mode for a plain data file, the only mode a landing writes over or deletes. A protocol constant of git.
const PLAIN_FILE_MODE = "100644";

// The job a shard runs in. The retry deadline of `config/push-retry.json` is looked up by it, and the file names none
// for it, so the policy's default applies. A protocol constant: a workflow job's name, which no config can rename.
export const SHARD_LANDING_TASK_KEY = "run-tasks";

/** What a shard hands its landing: where it ran, what its tasks declared, and the files it changed. */
export type LandShardCommitInput = Readonly<{
  // The checkout: the repository the commit is built in and the folder the tasks wrote their files under.
  root: string;
  // The commit the shard ran on. It is the checkout's `HEAD` and the one every baseline is read from.
  revision: string;
  // The UTC day of the wake, which the commit message names beside the tasks.
  today: string;
  tasks: readonly ShardTask[];
  catalog: LedgerCatalog;
  // The shard's one record, which no task owns. It is one of `written`, and the only one of them that is immutable.
  record: string;
  written: readonly string[];
  deleted: readonly string[];
  // The files the commit listing held when the tasks decided. A file a task deleted has to be one of them.
  listed: ReadonlySet<string>;
  authority: LandingAuthority;
  // The shard's machine files, which no task owns: each is added with its bytes in the raw folder of its ledger for
  // `day`, and a path outside those two folders, or one the shard also writes or deletes, refuses the commit.
  evidence?: Readonly<{ day: string; paths: readonly string[] }>;
}>;

/** Either a check refused the commit before it was pushed, or the delivery ended and said how. */
export type ShardLanded =
  | Readonly<{ kind: "delivered"; landing: GardenerLanding }>
  | Readonly<{ kind: "check-refused"; check: LandingCheck }>;

// Spread into the shard report as it is: the same fields, each in the shape the report gives it.
export type ShardEnding = Readonly<
  | {
    landing: ShardLanding;
    // The candidate that landed, or the tip that already held the shard's changes; null for any other word.
    commit: string | null;
    // The try the commit came to rest on, counted from 1.
    push_try: number;
    stale_paths: readonly string[];
    stale_count: number;
    stopped_because: null;
    check: null;
  }
  | { landing: null; commit: null; push_try: null; stale_paths: readonly []; stale_count: 0; stopped_because: "check-refused"; check: LandingCheck }
>;

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * Land exactly what the shard wrote and deleted as one commit on main. Checks that name a path run before git does: the
 * checkout has to be at `revision`, and each path is held to the folders the tasks' declarations permit, to the commit
 * listing and to the disk, and each evidence file to the two raw folders it may be added to. Each path's baseline is then
 * read once from `revision`, and `landCompletedMainBatch` does the fetch, the stale check, the private-index commit, the
 * push and the retry. The record and the evidence are added with their bytes and may not meet other bytes at their
 * paths; every other write replaces what `revision` held. A refusal here or there is a value; a defect, such as a thrown
 * error, is not caught.
 */
export async function landShardCommit(input: LandShardCommitInput): Promise<ShardLanded> {
  const { root, revision, record, authority } = input;
  const writes = [...new Set(input.written)].sort();
  const deletions = [...new Set(input.deleted)].sort();
  const deleting = new Set(deletions);
  if (!writes.includes(record) || writes.some(path => deleting.has(path))) {
    throw new TypeError("a shard's record is one of the files it writes, and no file is both written and deleted");
  }
  const refused = (check: LandingCheck): ShardLanded => ({ kind: "check-refused", check });

  const run = createGitRunner(root);
  const head = await run(["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (head.code !== 0 || head.stdout.trim() !== revision) return refused(refuseLanding("not-on-revision"));

  const claims = decideShardClaims(input.tasks, input.catalog);
  const checked = await checkShardOperations({ root, operations: { writes, deletions }, listed: input.listed, claims });
  if (checked !== null) return refused(checked);

  const evidence = [...new Set(input.evidence?.paths ?? [])].sort();
  const day = input.evidence?.day;
  const scopes = day === undefined ? [] : [nameRawScope("host-fingerprint", day), nameRawScope("task-performance", day)];
  const operations = new Set([...writes, ...deletions]);
  const stray = evidence.find(path => operations.has(path) || !scopes.some(scope => containsPath(path, scope)));
  if (stray !== undefined) return refused(refuseLanding("landing-integrity", stray));

  const baselines = await readOperationBaselines(run, revision, [...writes, ...deletions, ...evidence]);
  const baselineOf = (path: string): OperationBaseline | null => baselines.get(path) ?? null;
  const notPlain = [...writes, ...deletions, ...evidence].find(path => {
    const baseline = baselineOf(path);
    return baseline !== null && baseline.mode !== PLAIN_FILE_MODE;
  });
  if (notPlain !== undefined) return refused(refuseLanding("landing-integrity", notPlain));
  const unheld = deletions.find(path => baselineOf(path) === null);
  if (unheld !== undefined) return refused(refuseLanding("deletion-unlisted", unheld));

  // One file at a time: a shard can write many files, and none of them has to be held in memory whole.
  const added = new Set([record, ...evidence]);
  const filed: { path: string; sha256: string; immutable: boolean; baseline: OperationBaseline | null }[] = [];
  for (const path of [...writes, ...evidence]) {
    filed.push({ path, sha256: await hashFile(join(root, ...path.split("/"))), immutable: added.has(path), baseline: baselineOf(path) });
  }
  const result = await runWithoutLazyFetch(() => landCompletedMainBatch({
    authority: {
      // Only a scope that holds a file is claimed, so a shard with no evidence claims exactly what its tasks declare.
      write_permissions: [...new Set([...claims.write, ...scopes.filter(scope => evidence.some(path => containsPath(path, scope)))])],
      delete_permissions: [...claims.delete],
      committer: authority.committer,
      retry: authority.retry,
      task_key: authority.task_key,
      ...(authority.max_pushes === undefined ? {} : { max_pushes: authority.max_pushes }),
    },
    request: {
      source_tip: revision,
      message: `gardener: ${input.tasks.map(task => task.name).join(", ")} on ${input.today}`,
      writes: filed,
      deletions: deletions.map(path => ({ path, baseline: baselineOf(path) })),
    },
  }, { repository: root, sourceRoot: root }));
  return { kind: "delivered", landing: translateDeliveryResult(result) };
}

const stopped = (check: LandingCheck): ShardEnding => (
  { landing: null, commit: null, push_try: null, stale_paths: [], stale_count: 0, stopped_because: "check-refused", check }
);

/**
 * The words the shard report gives for how its commit came to rest. Landed, already on main, stale, lost and refused are
 * the five landing words; a check that refused, and a delivery that refused as unsafe, are a stop. A delivery that could
 * not prepare, or found nothing to land, is a defect and is raised, because a shard always writes its record.
 */
export function projectLanding(landed: ShardLanded): ShardEnding {
  if (landed.kind === "check-refused") return stopped(landed.check);
  const { landing } = landed;
  const resting = (word: ShardLanding, commit: string | null, stale: Readonly<{ paths: readonly string[]; count: number }> = { paths: [], count: 0 }): ShardEnding => ({
    landing: word, commit, push_try: Math.max(1, landing.push_count), stale_paths: stale.paths, stale_count: stale.count,
    stopped_because: null, check: null,
  });
  switch (landing.outcome) {
    case "landed":
      return resting("landed", landing.candidate);
    case "already-on-main":
      if (landing.observed_tip === null) throw new GardenerLandingError("result-breaks-contract");
      return resting("already-on-main", landing.observed_tip);
    case "stale":
      if (landing.refusal_count === 0) throw new GardenerLandingError("result-breaks-contract");
      return resting("stale", null, { paths: landing.refusal_paths, count: landing.refusal_count });
    case "lost":
      return resting("lost", null);
    case "refused":
      return resting("refused", null);
    case "integrity-refused":
      return stopped(refuseLanding("landing-integrity", landing.refusal_paths[0] ?? null));
    case "preparation-failure":
      throw new GardenerLandingError("preparation-failed");
    case "no-changes":
      throw new GardenerLandingError("nothing-to-land");
  }
}
