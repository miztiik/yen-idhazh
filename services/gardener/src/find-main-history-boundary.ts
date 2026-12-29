/** Which commit is the newest one old enough to collapse, read off author dates along the first parents? */
import { GIT_ISO_DATE } from "./format-git-instant";
import { formatUtcDay, readUtcDay, startOfDayBefore } from "./read-utc-day";
import { HistoryGitOutputRefused } from "./run-history-git";
import type { HistoryGit } from "./run-history-git";

export type HistoryBoundary =
  // Worth squashing: `behind` commits are collapsed into one root, and `after` are the first-parent commits
  // that follow the boundary, oldest first, which the rewrite recreates.
  | {
    readonly status: "squashable";
    readonly day: string;
    readonly boundary: string;
    readonly behind: number;
    readonly authored: string;
    readonly after: readonly string[];
  }
  // No commit is old enough.
  | { readonly status: "nothing-old-enough"; readonly day: string }
  // Every commit is old enough, and a squash would collapse the whole branch.
  | { readonly status: "boundary-is-tip"; readonly day: string }
  // The boundary is already the root, or one commit from it.
  | { readonly status: "already-pruned"; readonly day: string; readonly boundary: string; readonly behind: number };

const CHAIN_LINE = new RegExp(`^([0-9a-f]{40}) (-?[0-9]+) (${GIT_ISO_DATE.source.slice(1, -1)})$`);

/** The cut: 00:00 UTC on the day `keepDays` before `today`, in whole seconds, and that day's spelling. A commit authored at or before it is old. */
export function cutOfDay(today: string, keepDays: number): { readonly seconds: number; readonly day: string } {
  const todayMs = readUtcDay(today);
  if (todayMs === null) throw new RangeError("today is not a UTC day, YYYY-MM-DD");
  const cut = startOfDayBefore(todayMs, keepDays);
  return { seconds: cut / 1000, day: formatUtcDay(cut) };
}

/** How many commits `sha` reaches, itself included. */
export async function countCommits(git: HistoryGit, sha: string): Promise<number> {
  const counted = Number((await git.readText({ subcommand: "rev-list", args: ["--count", sha, "--"] })).trim());
  if (!Number.isSafeInteger(counted) || counted < 1) throw new HistoryGitOutputRefused("rev-list");
  return counted;
}

/**
 * The boundary is the last commit of the unbroken run, from the root along first parents, whose author dates
 * are all at or before the cut. So a commit near the tip that was authored long before it landed cannot pull
 * the boundary past newer work: the walk can keep more history than it might, never less. `--first-parent`
 * keeps a merged branch's own commits from being picked. The chain is read once, and it holds only the
 * commits the last squash kept. Every command that names a commit ends in `--`, so a file in the working tree
 * named like the commit's id cannot make the name ambiguous.
 */
export async function findMainHistoryBoundary(
  git: HistoryGit, input: { readonly tip: string; readonly today: string; readonly keepDays: number },
): Promise<HistoryBoundary> {
  const cut = cutOfDay(input.today, input.keepDays);
  const chain = await git.readText({ subcommand: "log", args: ["--first-parent", "--reverse", "--format=%H %at %aI", input.tip, "--"] });
  const commits = chain.split("\n").filter(line => line !== "").map(line => {
    const parsed = CHAIN_LINE.exec(line);
    if (parsed === null) throw new HistoryGitOutputRefused("log");
    return { sha: parsed[1]!, authoredSeconds: Number(parsed[2]), authored: parsed[3]! };
  });

  let found = -1;
  for (const [position, commit] of commits.entries()) {
    if (commit.authoredSeconds > cut.seconds) break;
    found = position;
  }
  const boundary = commits[found];
  if (boundary === undefined) return { status: "nothing-old-enough", day: cut.day };
  if (boundary.sha === input.tip) return { status: "boundary-is-tip", day: cut.day };

  const counted = await countCommits(git, boundary.sha);
  if (counted <= 1) return { status: "already-pruned", day: cut.day, boundary: boundary.sha, behind: counted };
  return {
    status: "squashable",
    day: cut.day,
    boundary: boundary.sha,
    behind: counted,
    authored: boundary.authored,
    after: commits.slice(found + 1).map(commit => commit.sha),
  };
}
