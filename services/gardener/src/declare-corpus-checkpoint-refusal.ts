/** How does a corpus history checkpoint that cannot be read name itself, without quoting what the file held? */

/**
 * The file that dates the last squash is missing, is reached through a link, or does not say a day. The due
 * check then prints no answer at all, because the job reads a missing line as "not due" and a wrong one as a
 * rewrite of `main` every day. `rule` is our own wording and never text copied from the file.
 */
export class CorpusCheckpointRefusal extends Error {
  constructor(readonly rule: string) {
    super(`Corpus history checkpoint cannot be read: ${rule}. No answer is printed, so the job stops before it can rewrite history on a guess.`);
    this.name = "CorpusCheckpointRefusal";
  }
}
