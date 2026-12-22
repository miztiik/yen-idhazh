/** Which commit is main at, and can this checkout be rewritten at all? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { HISTORY_BRANCH, HistoryGitOutputRefused } from "./run-history-git";
import type { HistoryGit } from "./run-history-git";

export type TipRefusal = "head-detached" | "wrong-branch" | "dirty-tree";

export type TipToRewrite =
  | { readonly status: "ready"; readonly tip: string }
  | { readonly status: "refused"; readonly reason: TipRefusal };

const HEAD_LINE = "# branch.head ";
const OID_LINE = "# branch.oid ";
const DETACHED = "(detached)";

/**
 * Read where main is, in one call: the branch the checkout is on, the commit it holds and whether a tracked
 * file has uncommitted changes, which a rewrite would lose. Untracked files are not changes.
 */
export async function readTipToRewrite(git: HistoryGit): Promise<TipToRewrite> {
  const report = await git.readText({ subcommand: "status", args: ["--porcelain=v2", "--branch", "--untracked-files=no"] });
  let head: string | undefined;
  let oid: string | undefined;
  let changed = false;
  for (const line of report.split("\n")) {
    if (line === "") continue;
    if (line.startsWith(HEAD_LINE)) head = line.slice(HEAD_LINE.length);
    else if (line.startsWith(OID_LINE)) oid = line.slice(OID_LINE.length);
    else if (!line.startsWith("# ")) changed = true;
  }
  if (head === undefined || oid === undefined) throw new HistoryGitOutputRefused("status");
  if (head === DETACHED) return { status: "refused", reason: "head-detached" };
  if (head !== HISTORY_BRANCH) return { status: "refused", reason: "wrong-branch" };
  if (changed) return { status: "refused", reason: "dirty-tree" };
  const tip = CommitShaSchema.safeParse(oid);
  if (!tip.success) throw new HistoryGitOutputRefused("status");
  return { status: "ready", tip: tip.data };
}
