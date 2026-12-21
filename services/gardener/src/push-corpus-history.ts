/** How is main pushed once, with a lease on the tip the rewrite started from, and how is a moved main told apart from any other failure? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { HISTORY_REF, HISTORY_REMOTE, HistoryGitFailure, HistoryGitOutputRefused } from "./run-history-git";
import type { HistoryGit } from "./run-history-git";
import { readOriginsTip } from "./take-origins-tip";

export type PushOutcome =
  | { readonly status: "landed" }
  // Origin's main is no longer the commit this pass read, so the push was refused: `read` is that commit and
  // `now` is what origin holds.
  | { readonly status: "moved"; readonly read: string; readonly now: string };

/**
 * A push did not succeed and origin's tip could not be read afterwards, so nothing says whether the candidate
 * landed. The run does not claim it did, and the error names the candidate so a person can look.
 */
export class HistoryPushUnconfirmed extends Error {
  constructor(readonly candidate: string, readonly pushExitCode: number) {
    super(`git push exited with code ${pushExitCode} and origin's tip could not be read, so ${candidate} may or may not have landed`);
    this.name = "HistoryPushUnconfirmed";
  }
}

/**
 * Push main once. A rewrite goes with a lease on `tipBefore`, so git replaces origin's main only while it
 * still holds that commit; the check and the update are one step where the push is received, so nothing can
 * land between them. A run that rewrote nothing goes without force, and git refuses that too once main moved,
 * because it is no longer a fast-forward. After a push that did not succeed origin's tip is read again, and
 * only that tells the three apart: origin holds this candidate, so the push landed whatever it reported;
 * origin holds another commit, so main moved; origin still holds `tipBefore`, so git failed for another
 * reason and the failure is thrown. When origin cannot be read at all the outcome is unconfirmed, and that is
 * thrown too.
 */
export async function pushCorpusHistory(
  git: HistoryGit,
  input: { readonly tipBefore: string; readonly candidate: string; readonly rewritten: boolean },
): Promise<PushOutcome> {
  const tipBefore = CommitShaSchema.parse(input.tipBefore);
  const candidate = CommitShaSchema.parse(input.candidate);
  const branch = `${HISTORY_REF}:${HISTORY_REF}`;
  // Written as two whole command lines and not one with a computed flag, so the one forcing push in this
  // repository is legible to a reader. The lease names the commit this run read before it rewrote anything,
  // never what origin holds when the push starts.
  const pushed = input.rewritten
    ? await git.attempt({
      subcommand: "push", args: [`--force-with-lease=${HISTORY_REF}:${tipBefore}`, HISTORY_REMOTE, branch], network: true, forwardOutput: true,
    })
    : await git.attempt({ subcommand: "push", args: [HISTORY_REMOTE, branch], network: true, forwardOutput: true });
  if (pushed.code === 0) return { status: "landed" };
  let now: string;
  try {
    now = await readOriginsTip(git);
  } catch (error) {
    if (error instanceof HistoryGitFailure || error instanceof HistoryGitOutputRefused) throw new HistoryPushUnconfirmed(candidate, pushed.code);
    throw error;
  }
  if (now === candidate) return { status: "landed" };
  if (now !== tipBefore) return { status: "moved", read: tipBefore, now };
  throw new HistoryGitFailure("push", pushed.code);
}
