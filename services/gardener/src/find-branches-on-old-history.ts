/** Which remote branches keep history that main no longer has? */
import { HistoryGitFailure, HistoryGitOutputRefused } from "./run-history-git";
import type { HistoryGit } from "./run-history-git";

// The remote-tracking branches of the history job's full clone, which fetched every branch.
const REMOTE_BRANCHES = "refs/remotes/origin/";
const SKIPPED: ReadonlySet<string> = new Set([`${REMOTE_BRANCHES}HEAD`, `${REMOTE_BRANCHES}main`]);

async function listBranches(git: HistoryGit, tip: string, cutDay: string): Promise<string[]> {
  const listed = await git.readText({ subcommand: "for-each-ref", args: ["--format=%(refname)", REMOTE_BRANCHES] });
  const stale: string[] = [];
  for (const ref of listed.split("\n").filter(name => name !== "" && !SKIPPED.has(name))) {
    // `merge-base` answers 1 when the two share no commit.
    const shared = await git.attempt({ subcommand: "merge-base", args: [ref, tip] });
    if (shared.code === 0) continue;
    if (shared.code !== 1) throw new HistoryGitFailure("merge-base", shared.code);
    const old = await git.readText({ subcommand: "rev-list", args: ["--max-count=1", `--until=${cutDay}T00:00:00Z`, ref, "--"] });
    if (old.trim() !== "") stale.push(ref.slice(REMOTE_BRANCHES.length));
  }
  return stale;
}

/**
 * A branch keeps old history when it shares no commit with `tip`, as every branch cut before a squash does, and
 * holds a commit older than the cut. A branch with a history of its own that is all recent keeps nothing old.
 * Names come back without the remote's prefix, or null when git could not answer: the push has already landed,
 * so this list never turns a squash into a failed one.
 */
export async function findBranchesOnOldHistory(
  git: HistoryGit, input: { readonly tip: string; readonly cutDay: string },
): Promise<string[] | null> {
  try {
    return await listBranches(git, input.tip, input.cutDay);
  } catch (error) {
    if (error instanceof HistoryGitFailure || error instanceof HistoryGitOutputRefused) return null;
    throw error;
  }
}
