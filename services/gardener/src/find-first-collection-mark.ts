/** On which UTC day does a first walk of a collection start, read from GitHub's own answers and never from a count of the whole collection? */
import type { CollectionApi } from "./create-github-collection-api";
import { COLLECTION_ROUTES, countAddress } from "./declare-github-paging";
import { TaskInputError } from "./declare-task-errors";
import { addUtcDays, daysBetween, isUtcDay } from "./name-utc-periods";
import { dayOf, readPageCount, readRepositoryCreatedAt } from "./read-github-page";

// A count of the whole collection could not do this: it says how many members there are, and nothing of the day
// the oldest one was made. So a first walk starts from the day the repository was created, and for the runs from
// counts of the runs created on or before a day. Each answer is a day a walk starts after: its mark.

function requireLine(line: string): string {
  if (!isUtcDay(line)) throw new TaskInputError(`the line of a first walk is a YYYY-MM-DD day, not ${JSON.stringify(line)}`);
  return line;
}

// The UTC day the repository was created, read from its own answer: no member is older.
async function createdOn(api: CollectionApi): Promise<string> {
  return dayOf(readRepositoryCreatedAt(await api.read("")));
}

// How many runs were created on or before the end of one UTC day: one search of one run.
async function runsOnOrBefore(api: CollectionApi, day: string): Promise<number> {
  return readPageCount(await api.read(countAddress(COLLECTION_ROUTES["workflow-runs"].route, `<=${day}T23:59:59Z`)), "runs");
}

/**
 * The UTC day a first walk of the runs starts after. No run is older than the repository, so a line before the day
 * it was created leaves nothing to walk: the mark is the line itself, and no page of runs is read. Otherwise the
 * oldest day with a run is found by halving the days from that one to the line, one count of the runs created on or
 * before a day a step - about 9 for a year of days - and the mark is the day before it. With no run on or before
 * the line, the mark is the line.
 */
export async function findFirstRunsMark(api: CollectionApi, line: string): Promise<string> {
  const last = requireLine(line);
  const created = await createdOn(api);
  if (last < created) return last;
  let low = created;
  let high = addUtcDays(last, 1);
  while (low < high) {
    const middle = addUtcDays(low, Math.floor(daysBetween(low, high) / 2));
    if (await runsOnOrBefore(api, middle) > 0) high = middle;
    else low = addUtcDays(middle, 1);
  }
  return addUtcDays(low, -1);
}

/**
 * The UTC day a first walk of the artifacts starts after, read from the repository's own day. No artifact is older
 * than the repository, so every one was created after the day before it was made, and a walk from the last page
 * reaches the oldest by itself - no halving is needed. A line before that day leaves nothing to walk: the mark is
 * the line, and no page is read.
 */
export async function findFirstArtifactsMark(api: CollectionApi, line: string): Promise<string> {
  const last = requireLine(line);
  const before = addUtcDays(await createdOn(api), -1);
  return before < last ? before : last;
}
