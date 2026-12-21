/** How does the checkout learn origin's main tip, and how does its own main move onto it after a refused push? */
import { HISTORY_REF, HISTORY_REMOTE, HistoryGitOutputRefused, readCommitSha } from "./run-history-git";
import type { HistoryGit } from "./run-history-git";
import { readTipToRewrite } from "./read-tip-to-rewrite";
import type { TipToRewrite } from "./read-tip-to-rewrite";

/** The commit origin's main holds right now, read without downloading anything. */
export async function readOriginsTip(git: HistoryGit): Promise<string> {
  const listed = (await git.readText({ subcommand: "ls-remote", args: [HISTORY_REMOTE, HISTORY_REF], network: true })).trim();
  const [tip, ref, ...rest] = listed.split(/\s+/);
  if (tip === undefined || ref !== HISTORY_REF || rest.length > 0) throw new HistoryGitOutputRefused("ls-remote");
  return readCommitSha(tip, "ls-remote");
}

/**
 * Fetch origin's main and put this checkout's main on it, leaving the refused rewrite behind. `--keep` and
 * not `--hard`: the record is committed by now, so the tree is clean, and a reset that met an uncommitted
 * change would refuse and not lose it. The answer is read the way the first pass read its own tip.
 */
export async function takeOriginsTip(git: HistoryGit): Promise<TipToRewrite> {
  await git.require({ subcommand: "fetch", args: ["--no-tags", HISTORY_REMOTE, HISTORY_REF], network: true });
  const fetched = readCommitSha(await git.readText({ subcommand: "rev-parse", args: ["--verify", "FETCH_HEAD^{commit}"] }), "rev-parse");
  await git.require({ subcommand: "reset", args: ["--keep", fetched, "--"] });
  return readTipToRewrite(git);
}
