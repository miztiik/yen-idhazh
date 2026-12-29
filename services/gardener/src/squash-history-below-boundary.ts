/** How are the boundary commit and everything before it collapsed into one new root that holds the boundary's whole tree? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { formatGitInstant, GIT_ISO_DATE } from "./format-git-instant";
import { buildIdentityEnvironment } from "./read-publication-identity";
import type { PublicationIdentity } from "./read-publication-identity";
import { HistoryGitOutputRefused, decodeGitText, readCommitSha } from "./run-history-git";
import type { HistoryGit } from "./run-history-git";

export type SquashBelow =
  | { readonly status: "squashed"; readonly root: string }
  | { readonly status: "refused"; readonly reason: "boundary-unresolved" };

// The new root's message names the task that made it, so a person reading history sees where it came from. An
// earlier squash root is folded into the next one, so no older spelling stays behind.
export function formatSquashMessage(keepDays: number): string {
  return `squash-main-history: squash commits older than ${keepDays} days`;
}

/**
 * Make the orphan root. It holds the boundary's complete tree, so no data is lost, only the deltas behind
 * it, which is also why no `keep_generations` knob is needed: the root holds one whole dataset and the tip
 * another, so the last two always survive. It carries the boundary's author date, because the next squash
 * reads author dates and a root dated today would stop it for another whole window.
 */
export async function squashHistoryBelow(
  git: HistoryGit,
  input: { readonly boundary: string; readonly message: string; readonly identity: PublicationIdentity; readonly nowMs: number },
): Promise<SquashBelow> {
  if (!CommitShaSchema.safeParse(input.boundary).success) return { status: "refused", reason: "boundary-unresolved" };
  // Reading the author date is also the proof that the boundary is a commit this repository holds.
  const read = await git.attempt({ subcommand: "log", args: ["-1", "--format=%aI", input.boundary, "--"] });
  if (read.code !== 0) return { status: "refused", reason: "boundary-unresolved" };
  const authored = decodeGitText(read.stdout, "log").trim();
  if (!GIT_ISO_DATE.test(authored)) throw new HistoryGitOutputRefused("log");
  const root = await git.readText({
    subcommand: "commit-tree",
    args: [`${input.boundary}^{tree}`, "-m", input.message],
    env: { ...buildIdentityEnvironment(input.identity), GIT_AUTHOR_DATE: authored, GIT_COMMITTER_DATE: formatGitInstant(input.nowMs) },
  });
  return { status: "squashed", root: readCommitSha(root, "commit-tree") };
}
