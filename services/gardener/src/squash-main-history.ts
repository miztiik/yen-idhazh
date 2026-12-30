/** How do the squash, the record and the push run in order, and how does a refused push start a whole new pass? */
import type { HistoryPolicy } from "@idhazh/common-contracts";
import { checkRewrittenTipTree } from "./check-rewritten-tip-tree";
import { checkWrittenPathsAreOwned } from "./check-written-paths-are-owned";
import { commitSquashRecord } from "./commit-squash-record";
import { MainHistorySquashResultSchema } from "./declare-main-history-squash-result";
import type { MainHistorySquashResult, HistoryRefusal } from "./declare-main-history-squash-result";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { findBranchesOnOldHistory } from "./find-branches-on-old-history";
import { countCommits, findMainHistoryBoundary } from "./find-main-history-boundary";
import type { HistoryBoundary } from "./find-main-history-boundary";
import { nameThrownType } from "./name-thrown-type";
import { pushMainHistory } from "./push-main-history";
import { readPublicationIdentity } from "./read-publication-identity";
import { readTipToRewrite } from "./read-tip-to-rewrite";
import { readUtcDay } from "./read-utc-day";
import type { SquashPass } from "./record-squash-row";
import { replayHistoryAbove } from "./replay-history-above-boundary";
import { createHistoryGit, readCommitSha } from "./run-history-git";
import type { HistoryGit } from "./run-history-git";
import { formatSquashMessage, squashHistoryBelow } from "./squash-history-below-boundary";
import { takeOriginsTip } from "./take-origins-tip";

/** The files a recorder wrote, relative to the repository and POSIX-separated. */
export type WrittenPaths = readonly string[];

/** What a recorder is handed, once for the run: the checkout to write in, the wake's UTC day and the declaration. */
export type RecordRunContext = {
  readonly repo: string;
  readonly today: string;
  readonly policy: HistoryPolicy;
};

/** The facts a run reports while it works, for the log to word. */
export type MainHistorySquashProgress =
  | { readonly event: "nothing-old-enough"; readonly day: string }
  | { readonly event: "boundary-is-tip"; readonly day: string }
  | { readonly event: "boundary-resolved"; readonly day: string; readonly boundary: string }
  | { readonly event: "already-pruned"; readonly boundary: string; readonly behind: number }
  | { readonly event: "collapsed"; readonly commits: number; readonly root: string }
  | { readonly event: "record-unchanged" }
  | { readonly event: "push-refused"; readonly read: string; readonly now: string; readonly retry_after_seconds: number | null }
  | { readonly event: "pass-started"; readonly push: number; readonly of: number; readonly tip: string };

export type MainHistorySquashRequest = {
  // The checkout whose main is rewritten, as data. No code is read from it: the program that runs is the
  // caller's, from another checkout, because a rewrite replaces this tree under whatever it runs from.
  readonly repo: string;
  readonly policy: HistoryPolicy;
  // The UTC day of this wake, as the due check printed it: the one clock read of the run.
  readonly today: string;
  // Records the run into the squash checkpoint inside `repo` and returns the files it wrote. It is called
  // once per pass, so a pass after a refused push records from the new tip's copy of the file. The job's
  // recorder is `record-squash-checkpoint.ts`; a test stands another in.
  readonly recordRun: (context: RecordRunContext) => Promise<WrittenPaths>;
  // Files the pass's row in the Gardener's record and returns the file it wrote, committed with the checkpoint.
  // The job's is `record-squash-row.ts`, which holds the file to the record's own place, not to the task's folders.
  readonly recordRow?: (context: RecordRunContext, pass: SquashPass) => Promise<WrittenPaths>;
  // The clock that dates the commits the rewrite makes. Whole UTC seconds are all a commit holds.
  readonly now?: () => number;
  readonly report?: (progress: MainHistorySquashProgress) => void;
  // Variables passed to every git command on purpose, over its minimal environment.
  readonly gitEnvironment?: Readonly<Record<string, string>>;
  // Where git's own words go when a command fails or a push ends. The default is the step log.
  readonly writeGitDiagnostic?: (text: string) => void;
  // Checked before each pass and before each push, so a stopped run starts neither. A git command already
  // running is not killed: an abandoned push would leave its outcome unknown.
  readonly signal?: AbortSignal;
};

function reportBoundary(boundary: HistoryBoundary, report: (progress: MainHistorySquashProgress) => void): void {
  if (boundary.status === "nothing-old-enough" || boundary.status === "boundary-is-tip") {
    report({ event: boundary.status, day: boundary.day });
    return;
  }
  report({ event: "boundary-resolved", day: boundary.day, boundary: boundary.boundary });
  if (boundary.status === "already-pruned") report({ event: "already-pruned", boundary: boundary.boundary, behind: boundary.behind });
}

async function readHead(git: HistoryGit): Promise<string> {
  return readCommitSha(await git.readText({ subcommand: "rev-parse", args: ["--verify", "HEAD^{commit}"] }), "rev-parse");
}

/**
 * The whole squash, in order. Resolve the boundary; squash and replay when there is one; record the run and
 * commit it; then push, with a lease on the tip this pass started from. A push refused because origin's main
 * moved is followed, after `push_retry_delay_seconds`, by the whole squash again on origin's new tip, up to
 * `push_attempts` pushes in all, because the rewrite replaced every commit below the old tip and pushing it
 * again would be refused again. The last refusal leaves the record on this checkout alone, so the squash is
 * due again at the next wake. A dry run resolves the boundary, says what a squash would collapse, and writes,
 * records and pushes nothing. The run is recorded whether or not anything was old enough: an unrecorded run
 * is due again at the next wake, and a clone every day is what that costs. A committed file it cannot use is
 * thrown as `GardenerDeclarationRefusal`, which names the file and the rule; a failed git command and a push
 * of unknown outcome are thrown too.
 */
export async function squashMainHistory(request: MainHistorySquashRequest): Promise<MainHistorySquashResult> {
  const { policy, today } = request;
  if (readUtcDay(today) === null) throw new RangeError("today is not a UTC day, YYYY-MM-DD");
  const report = request.report ?? (() => undefined);
  const now = request.now ?? Date.now;
  const keepDays = policy.window.value;
  let pushes = 0;
  const refused = (reason: HistoryRefusal, detail: { commit?: string; errorType?: string } = {}): MainHistorySquashResult =>
    MainHistorySquashResultSchema.parse({
      status: "refused", reason, pushes, commit: detail.commit ?? null, error_type: detail.errorType ?? null,
    });

  // Refused before any git command runs, so a declaration that is not live rewrites nothing.
  if (policy.lifecycle_status !== "active") return refused("task-not-active");

  const git = createHistoryGit({
    repo: request.repo,
    ...(request.gitEnvironment === undefined ? {} : { environment: request.gitEnvironment }),
    ...(request.writeGitDiagnostic === undefined ? {} : { writeDiagnostic: request.writeGitDiagnostic }),
  });
  const first = await readTipToRewrite(git);
  if (first.status === "refused") return refused(first.reason);
  let tipBefore = first.tip;
  let boundary = await findMainHistoryBoundary(git, { tip: tipBefore, today, keepDays });
  reportBoundary(boundary, report);

  if (policy.dry_run) {
    return MainHistorySquashResultSchema.parse({
      status: "dry-run",
      would_collapse: boundary.status === "squashable"
        ? { boundary: boundary.boundary, commits: boundary.behind, authored: boundary.authored }
        : null,
    });
  }

  const identity = await readPublicationIdentity(request.repo);
  // Made once for the run: a pass after a refused push records under the same context as the first.
  const context: RecordRunContext = { repo: request.repo, today, policy };

  for (let pass = 1; ; pass += 1) {
    request.signal?.throwIfAborted();
    const began = performance.now();
    let head = tipBefore;
    let root: string | null = null;
    if (boundary.status === "squashable") {
      const squashed = await squashHistoryBelow(git, {
        boundary: boundary.boundary, message: formatSquashMessage(keepDays), identity, nowMs: now(),
      });
      if (squashed.status === "refused") return refused(squashed.reason);
      const replayed = await replayHistoryAbove(git, { commits: boundary.after, onto: squashed.root });
      if (replayed.status === "refused") return refused(replayed.reason, replayed.commit === null ? {} : { commit: replayed.commit });
      if (!(await checkRewrittenTipTree(git, { before: tipBefore, after: replayed.tip }))) return refused("tip-tree-moved");
      await git.require({ subcommand: "reset", args: ["--keep", replayed.tip, "--"] });
      head = replayed.tip;
      root = squashed.root;
      report({ event: "collapsed", commits: boundary.behind, root });
    }

    const seen = request.recordRow === undefined ? 0 : await countCommits(git, tipBefore);
    let written: WrittenPaths;
    let row: WrittenPaths = [];
    try {
      written = await request.recordRun(context);
      if (request.recordRow !== undefined) {
        row = await request.recordRow(context, {
          seen, collapsed: root !== null && boundary.status === "squashable" ? boundary.behind : 0,
          cutDay: boundary.day, durationMs: performance.now() - began, endedAtMs: now(),
        });
      }
    } catch (error) {
      if (error instanceof GardenerDeclarationRefusal) throw error;
      return refused("record-failed", { errorType: nameThrownType(error) });
    }
    if (!checkWrittenPathsAreOwned(written, policy.owns)) return refused("record-wrote-unowned-path");
    const committed = await commitSquashRecord(git, { written: [...written, ...row], today, identity, nowMs: now() });
    if (committed === "unchanged") report({ event: "record-unchanged" });
    else head = await readHead(git);

    request.signal?.throwIfAborted();
    pushes += 1;
    const pushed = await pushMainHistory(git, { tipBefore, candidate: head, rewritten: root !== null });
    if (pushed.status === "landed") {
      const stale_branches = await findBranchesOnOldHistory(git, { tip: head, cutDay: boundary.day });
      return MainHistorySquashResultSchema.parse(root !== null && boundary.status === "squashable"
        ? { status: "rewritten", tip_before: tipBefore, tip: head, root, collapsed_commits: boundary.behind, pushes, stale_branches }
        : { status: "recorded-without-rewrite", tip_before: tipBefore, tip: head, pushes, stale_branches });
    }

    const last = pass >= policy.push_attempts;
    report({
      event: "push-refused", read: pushed.read, now: pushed.now, retry_after_seconds: last ? null : policy.push_retry_delay_seconds,
    });
    if (last) return MainHistorySquashResultSchema.parse({ status: "pushes-exhausted", tip_read: pushed.read, tip_now: pushed.now, pushes });
    await Bun.sleep(policy.push_retry_delay_seconds * 1000);
    const taken = await takeOriginsTip(git);
    if (taken.status === "refused") return refused(taken.reason);
    tipBefore = taken.tip;
    report({ event: "pass-started", push: pass + 1, of: policy.push_attempts, tip: tipBefore });
    boundary = await findMainHistoryBoundary(git, { tip: tipBefore, today, keepDays });
    reportBoundary(boundary, report);
  }
}
