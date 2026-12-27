/** On which UTC day does a first walk of the artifacts start, read from GitHub's own answer and never from a count of them? */
import type { CollectionApi } from "./create-github-collection-api";
import { TaskInputError } from "./declare-task-errors";
import { addUtcDays, isUtcDay } from "./name-utc-periods";
import { dayOf, readRepositoryCreatedAt } from "./read-github-page";

// A count of the whole collection could not do this: it says how many members there are, and nothing of the day
// the oldest one was made. So a first walk starts from the day the repository was created. The answer is a day a
// walk starts after: its mark.

function requireLine(line: string): string {
  if (!isUtcDay(line)) throw new TaskInputError(`the line of a first walk is a YYYY-MM-DD day, not ${JSON.stringify(line)}`);
  return line;
}

// The UTC day the repository was created, read from its own answer: no member is older.
async function createdOn(api: CollectionApi): Promise<string> {
  return dayOf(readRepositoryCreatedAt(await api.read("")));
}

/**
 * The UTC day a first walk of the artifacts starts after, read from the repository's own day. No artifact is older
 * than the repository, so every one was created after the day before it was made, and a walk from the last page
 * reaches the oldest by itself. A line before that day leaves nothing to walk: the mark is the line, and no page is
 * read.
 */
export async function findFirstArtifactsMark(api: CollectionApi, line: string): Promise<string> {
  const last = requireLine(line);
  const before = addUtcDays(await createdOn(api), -1);
  return before < last ? before : last;
}
