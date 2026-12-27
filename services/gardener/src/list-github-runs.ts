/** Which workflow runs did GitHub create on each UTC day of a span, searched under the limits of its search? */
import type { Collection } from "./take-collection-members";
import { countPagesRead } from "./create-github-collection-api";
import type { CollectionApi } from "./create-github-collection-api";
import {
  COLLECTION_ROUTES, HOURS_A_DAY, SEARCH_LIMIT, lastPageOf, memberAddress, pageAddress,
} from "./declare-github-paging";
import { TaskInputError } from "./declare-task-errors";
import { addUtcDays, isUtcDay } from "./name-utc-periods";
import { dayOf, readPageCount, readRunPage } from "./read-github-page";
import type { RunRecord } from "./read-github-page";
import { removeCollectionMember } from "./remove-collection-member";

const { route } = COLLECTION_ROUTES["workflow-runs"];

// Every run one listing holds, its last page first and its first page last. A run deleted from a page moves every
// later run up one place, so a walk front to back that deletes as it goes would start each next page past runs
// nobody read, and a walk from a mark would then pass them for good. Read from the last page back, a delete moves
// only runs already read. The first page, read first for its count, is handed on last: it holds the newest runs of
// the listing, and deleting older ones moves none of them.
export async function* fromTheLastPage<Run>(
  first: unknown, page: (number: number) => Promise<unknown>, read: (answer: unknown) => readonly Run[],
): AsyncGenerator<Run> {
  for (let number = lastPageOf(readPageCount(first, "runs")); number > 1; number -= 1) {
    yield* read(await page(number));
  }
  yield* read(first);
}

const twoDigits = (hour: number): string => String(hour).padStart(2, "0");

// The runs of one span of creation instants. Nothing new is created in a span that has passed, so the count does
// not grow underneath the walk.
const inSpan = (api: CollectionApi, span: string, first: unknown): AsyncGenerator<RunRecord> => (
  fromTheLastPage(first, page => api.read(pageAddress(route, page, span)), readRunPage)
);

// Every run created on one UTC day: one search, or one an hour when the day holds more than one search returns.
// Both ends of every span carry `Z`, so which day is meant is never left to GitHub. A day over the limit is
// searched again an hour at a time and its first answer is dropped, because one search would miss runs past the
// limit. An hour over it is refused by name rather than read in part: the pass then fails, and its mark stays on
// the last day it read whole.
async function* runsOn(api: CollectionApi, day: string): AsyncGenerator<RunRecord> {
  const whole = `${day}T00:00:00Z..${day}T23:59:59Z`;
  const first = await api.read(pageAddress(route, 1, whole));
  if (readPageCount(first, "runs") <= SEARCH_LIMIT) {
    yield* inSpan(api, whole, first);
    return;
  }
  for (let hour = 0; hour < HOURS_A_DAY; hour += 1) {
    const span = `${day}T${twoDigits(hour)}:00:00Z..${day}T${twoDigits(hour)}:59:59Z`;
    const answer = await api.read(pageAddress(route, 1, span));
    const count = readPageCount(answer, "runs");
    if (count > SEARCH_LIMIT) {
      throw new TaskInputError(
        `${count} runs were created in the hour from ${day}T${twoDigits(hour)}:00:00Z, over the ${SEARCH_LIMIT} one search returns, so the hour cannot be read whole. `
        + "The mark stays on the day before until the runs are searched in spans shorter than an hour",
      );
    }
    yield* inSpan(api, span, answer);
  }
}

// Every run created after one UTC day and up to another, a day at a time, oldest first.
async function* runsCreated(api: CollectionApi, after: string, through: string): AsyncGenerator<RunRecord> {
  for (let day = addUtcDays(after, 1); day <= through; day = addUtcDays(day, 1)) yield* runsOn(api, day);
}

/**
 * Whole workflow runs and their logs, created after one UTC day and up to another. Listed one UTC day at a time,
 * oldest day first, which is the order a walk from a mark needs: every run of a day is listed before any run of
 * the next. Every page read is counted.
 *
 * `size_bytes` is 0 for every one of them, and that is the honest number: the API publishes no size for a run's
 * logs, and the only way to learn one is to download the log archive, which costs more bandwidth than the
 * deletion saves. A pass over this collection reports what it deleted and says nothing about bytes.
 */
export function createRunsCollection(api: CollectionApi, span: { after: string; through: string }): Collection<RunRecord> {
  for (const day of [span.after, span.through]) {
    if (!isUtcDay(day)) throw new TaskInputError(`a span of runs is bounded by YYYY-MM-DD days, not ${JSON.stringify(day)}`);
  }
  const counted = countPagesRead(api);
  return {
    name: "workflow-runs",
    listing: () => runsCreated(counted.api, span.after, span.through),
    describe: record => ({ id: record.id, day: dayOf(record.created_at), size_bytes: 0, label: record.label }),
    remove: record => removeCollectionMember(counted.api, memberAddress(route, record.id)),
    pagesRead: counted.pages,
  };
}
