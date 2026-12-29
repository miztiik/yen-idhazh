/** How is exactly what the run wrote committed, and is nothing committed when the stamp did not move? */
import { formatGitInstant } from "./format-git-instant";
import { buildIdentityEnvironment } from "./read-publication-identity";
import type { PublicationIdentity } from "./read-publication-identity";
import { HistoryGitFailure } from "./run-history-git";
import type { HistoryGit } from "./run-history-git";

// The message of the commit that records the run.
export function formatRecordMessage(today: string): string {
  return `squash-main-history: record ${today}`;
}

/**
 * Stage the files the run wrote and commit them as the publication identity, dated by the clock it was given.
 * A run already recorded today stages nothing new, so it commits nothing and the push that follows has nothing
 * to add.
 */
export async function commitSquashRecord(
  git: HistoryGit,
  input: { readonly written: readonly string[]; readonly today: string; readonly identity: PublicationIdentity; readonly nowMs: number },
): Promise<"committed" | "unchanged"> {
  if (input.written.length > 0) await git.require({ subcommand: "add", args: ["--", ...input.written] });
  // `diff --quiet` answers by its code: 0 for no difference, 1 for one. Anything else is a failed command.
  const staged = await git.attempt({ subcommand: "diff", args: ["--cached", "--quiet"] });
  if (staged.code === 0) return "unchanged";
  if (staged.code !== 1) throw new HistoryGitFailure("diff", staged.code);
  const instant = formatGitInstant(input.nowMs);
  await git.require({
    subcommand: "commit",
    args: ["--quiet", "-m", formatRecordMessage(input.today)],
    env: { ...buildIdentityEnvironment(input.identity), GIT_AUTHOR_DATE: instant, GIT_COMMITTER_DATE: instant },
  });
  return "committed";
}
