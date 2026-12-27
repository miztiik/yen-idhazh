/** Which numbers and addresses of GitHub's paging does a collection walk use? */
import type { PrunableCollection } from "@idhazh/common-contracts";

// The largest page the Actions API serves. One request a hundred members is the difference between six requests
// and 612 for the artifact collection. GitHub's number, not a knob.
export const PAGE_SIZE = 100;

// Where each collection's members are listed, what key of the answer holds them, and how to address one. The
// single place a route is spelled, so a collection cannot be listed from one path and deleted through another.
// Total over the vocabulary: a collection added to it does not compile until it names its route.
export const COLLECTION_ROUTES = {
  "workflow-artifacts": { route: "actions/artifacts", key: "artifacts" },
} as const satisfies Record<PrunableCollection, { route: string; key: string }>;

/** The repository-relative address of one page of a route. */
export function pageAddress(route: string, page: number): string {
  return `${route}?per_page=${PAGE_SIZE}&page=${page}`;
}

/** The address of one member of a route. */
export function memberAddress(route: string, id: string): string {
  return `${route}/${id}`;
}

/** The number of the last page a first page's count names: 0 when the count is 0. */
export function lastPageOf(count: number): number {
  return Math.ceil(count / PAGE_SIZE);
}
