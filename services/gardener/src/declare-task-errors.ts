/** Which typed errors does a Gardener task raise or meet, so that no caller reads an error's text to learn what it means? */

// An error's text can carry what a pass read from the open web, so every decision is made from the
// class of the error (and a status or header the class carries), never from the words it says.

/** An input that breaks a rule: what was asked, and why the answer is no. */
export class TaskInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** A named refusal whose data or policy needs a person's decision, and that no later wake can settle. */
export class ManualActionError extends TaskInputError {}

/**
 * A path under a listed folder that no step named, so the listing cannot answer for it. Not a
 * `TaskInputError`, so a handler that skips bad data cannot skip this defect too.
 */
export class PathNotNamedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathNotNamedError";
  }
}

/** A file the commit holds is still not on disk after the checkout was widened for it. */
export class FileNotFetchedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileNotFetchedError";
  }
}

const THOUSANDS = new Intl.NumberFormat("en-US");

/**
 * A fetch would download more than is left of the shard's download budget. Not a `TaskInputError`: a
 * compaction step refuses a period over a file it cannot read, and a spent budget is not that. The step stops
 * at the period instead, and a later wake, with a whole budget, takes it. All three numbers are bytes.
 */
export class OverBudgetError extends Error {
  readonly needed: number;
  readonly room: number;
  readonly budget: number;

  constructor(sizes: { needed: number; room: number; budget: number }) {
    super(
      `the fetch would download ${THOUSANDS.format(sizes.needed)} bytes, and ${THOUSANDS.format(Math.max(sizes.room, 0))} of the `
      + `shard's ${THOUSANDS.format(sizes.budget)} are left`,
    );
    this.name = "OverBudgetError";
    this.needed = sizes.needed;
    this.room = sizes.room;
    this.budget = sizes.budget;
  }
}

/** GitHub answered with an HTTP status. The body is never kept; header names are stored in lower case. */
export class GithubApiError extends Error {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;

  constructor(status: number, headers: Readonly<Record<string, string>> = {}) {
    super(`GitHub answered ${status}`);
    this.name = "GithubApiError";
    this.status = status;
    this.headers = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  }
}

/** GitHub could not be reached: a connection failed or timed out before any HTTP answer came back. */
export class GithubUnreachableError extends Error {
  constructor() {
    super("GitHub could not be reached");
    this.name = "GithubUnreachableError";
  }
}
