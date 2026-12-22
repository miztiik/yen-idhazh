/** Does the rewritten tip hold exactly the tree the old tip held? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { HistoryGitOutputRefused } from "./run-history-git";
import type { HistoryGit } from "./run-history-git";

/**
 * A rewrite changes which commits hold the tree, never the tree at the tip, so a tip that holds another tree
 * is a rewrite that went wrong. It is asked before any branch moves, so a wrong one is thrown away with the
 * commit objects it made and the checkout is untouched.
 */
export async function checkRewrittenTipTree(
  git: HistoryGit, input: { readonly before: string; readonly after: string },
): Promise<boolean> {
  const before = CommitShaSchema.parse(input.before);
  const after = CommitShaSchema.parse(input.after);
  const trees = (await git.readText({ subcommand: "rev-parse", args: [`${before}^{tree}`, `${after}^{tree}`] })).trim().split("\n");
  if (trees.length !== 2) throw new HistoryGitOutputRefused("rev-parse");
  return trees[0] === trees[1];
}
