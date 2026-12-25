/** Which artifacts does a walk from the oldest end hand on, one page at a time, each page checked before any member of it is used? */
import type { Collection } from "./take-collection-members";
import { countPagesRead } from "./create-github-collection-api";
import type { CollectionApi } from "./create-github-collection-api";
import { COLLECTION_ROUTES, PAGE_SIZE, lastPageOf, memberAddress, pageAddress } from "./declare-github-paging";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import { TaskInputError } from "./declare-task-errors";
import { isUtcDay } from "./name-utc-periods";
import { dayOf, readArtifactPage, readArtifactsListed, readPageCount } from "./read-github-page";
import type { ArtifactRecord } from "./read-github-page";
import { removeCollectionMember } from "./remove-collection-member";

const { route } = COLLECTION_ROUTES["workflow-artifacts"];
const COLLECTION = "workflow-artifacts";

// Sorted by the instant text, which sorts as time because every instant carries `Z`; equal instants keep the order the page listed them in.
const byCreation = (left: ArtifactRecord, right: ArtifactRecord): number => (
  left.created_at < right.created_at ? -1 : left.created_at > right.created_at ? 1 : 0
);

/**
 * GitHub's artifacts from the oldest end, one page at a time, each page checked before use. GitHub lists the
 * artifacts by id, newest first, and a delete moves every later artifact up one place. So the first page is read
 * only for its count, which names the last page, and the walk reads from the last page back: a delete then moves
 * only artifacts already read. The first page is handed on last, as it was read.
 *
 * The order it checks is by UTC day, the order the walk relies on. An artifact's id and the instant it was
 * created disagree by up to an hour, so each page is sorted by that instant, and the oldest day on each page must
 * be at or after the newest day on every page read before it. The next page is read and checked before any member
 * of the page in hand reaches the pass, so a pass that ends inside a page never ends past a boundary nobody checked.
 *
 * A failed check costs completeness, never safety, because the pass still holds every member to the window. When
 * the order breaks, the walk hands on every page, still from the last back, and no longer stops at the line. When
 * a page's count is not the first page's less what this walk deleted, an artifact may have moved onto a page
 * already read; when the list does not end where the count says, the walk may have started in the middle of it.
 * Either way the walk is no longer intact, and the pass keeps its mark. Each check that fails is said once, as an
 * event of its own. One walk serves one pass.
 */
export function createArtifactsCollection(api: CollectionApi, options: { through: string; emit: EmitGardenerEvent }): Collection<ArtifactRecord> {
  const { through, emit } = options;
  if (!isUtcDay(through)) throw new TaskInputError(`a walk of artifacts ends on a YYYY-MM-DD day, not ${JSON.stringify(through)}`);
  const counted = countPagesRead(api);
  let deleted = 0;
  let inOrder = true;
  let countIntact = true;

  // A page counted other than the first page less this walk's deletes is not intact.
  const checkCount = (page: number, counts: { counted: number; first: number }): void => {
    const expected = counts.first - deleted;
    if (counts.counted === expected || !countIntact) return;
    countIntact = false;
    emit("PageCountChanged", { severity: "warning", collection: COLLECTION, page, counted: counts.counted, expected });
  };

  // The list ends where the count says: on this page, and with no artifact after it. The last page holds what is
  // left of the count after the pages before it. When that is a full page, the page after it is read and must be
  // empty; its artifacts are never handed on. A count that stopped short of the list would otherwise start the
  // walk in the middle of it, and the mark would pass the older pages unread.
  const checkEnd = async (page: number, counts: { held: number; first: number }): Promise<void> => {
    if (!countIntact) return;
    const left = counts.first - PAGE_SIZE * (page - 1);
    if (counts.held === left && (counts.held < PAGE_SIZE || readArtifactsListed(await counted.api.read(pageAddress(route, page + 1))) === 0)) return;
    countIntact = false;
    emit("ListEndMissing", { severity: "warning", collection: COLLECTION, page, first_count: counts.first });
  };

  // A page whose oldest day comes before a day on a page read before it breaks the order.
  const checkOrder = (page: number, oldest: string, before: string | null): void => {
    if (before === null || oldest >= before || !inOrder) return;
    inOrder = false;
    emit("PageOutOfOrder", { severity: "warning", collection: COLLECTION, page });
  };

  // Each page from the last to the first, oldest member first, checked as it is read.
  async function* checkedPages(): AsyncGenerator<ArtifactRecord[]> {
    const first = await counted.api.read(pageAddress(route, 1));
    const firstCount = readPageCount(first, "artifacts");
    const last = lastPageOf(firstCount);
    let newest = null as string | null;
    for (let page = last; page >= 1; page -= 1) {
      const answer = page === 1 ? first : await counted.api.read(pageAddress(route, page));
      const members = readArtifactPage(answer).sort(byCreation);
      if (page > 1) checkCount(page, { counted: readPageCount(answer, "artifacts"), first: firstCount });
      if (page === last) await checkEnd(page, { held: members.length, first: firstCount });
      const oldest = members[0];
      const latest = members.at(-1);
      if (oldest !== undefined && latest !== undefined) {
        checkOrder(page, dayOf(oldest.created_at), newest);
        const day = dayOf(latest.created_at);
        newest = newest === null || day > newest ? day : newest;
      }
      yield members;
    }
  }

  // Every artifact the walk reaches, oldest first, up to the first created after the line.
  async function* members(): AsyncGenerator<ArtifactRecord> {
    const pages = checkedPages();
    try {
      const opening = await pages.next();
      let held = opening.done === true ? [] : opening.value;
      for (;;) {
        const after = await pages.next();
        for (const record of held) {
          if (inOrder && dayOf(record.created_at) > through) return;
          yield record;
        }
        if (after.done === true) return;
        held = after.value;
      }
    } finally {
      await pages.return(undefined);
    }
  }

  return {
    name: COLLECTION,
    listing: members,
    describe: record => ({ id: record.id, day: dayOf(record.created_at), size_bytes: record.size_bytes, label: record.label }),
    // One DELETE, counted, so a page read after it is held to the count it left.
    remove: async record => {
      await removeCollectionMember(counted.api, memberAddress(route, record.id));
      deleted += 1;
    },
    // Whether every page read so far kept day order and the count the first page set.
    listingIntact: () => inOrder && countIntact,
    pagesRead: counted.pages,
  };
}
