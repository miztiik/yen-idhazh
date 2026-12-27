/** Which numbers and addresses of GitHub's paging do the collection drivers share? */
import type { PrunableCollection } from "@idhazh/common-contracts";

// The largest page the Actions API serves. One request a hundred members is the difference between six requests
// and 612 for the artifact collection. GitHub's number, not a knob.
export const PAGE_SIZE = 100;

// The most runs one search by creation instant returns, however many pages are asked for. GitHub's number, not a
// knob: a span holding more is read in parts.
export const SEARCH_LIMIT = 1000;

// The hours a UTC day is split into when it holds more runs than one search returns. UTC keeps no daylight
// saving, so every day has exactly this many.
export const HOURS_A_DAY = 24;

// Where each collection's members are listed, what key of the answer holds them, and how to address one. The
// single place a route is spelled, so a collection cannot be listed from one path and deleted through another.
// Total over the vocabulary: a collection added to it does not compile until it names its route.
export const COLLECTION_ROUTES = {
  "workflow-artifacts": { route: "actions/artifacts", key: "artifacts" },
  "workflow-runs": { route: "actions/runs", key: "workflow_runs" },
  "leftover-workflow-runs": { route: "actions/runs", key: "workflow_runs" },
} as const satisfies Record<PrunableCollection, { route: string; key: string }>;

// What the leftover walk reads besides runs: the workflows GitHub lists, the branches, and the folder a workflow
// file lives in. GitHub's own routes and folder, not knobs.
export const WORKFLOWS_ROUTE = "actions/workflows";
export const BRANCHES_ROUTE = "branches";
export const WORKFLOW_FOLDER = ".github/workflows";

/** The address that lists the files of a folder as a branch holds them. */
export function folderAddress(folder: string, branch: string): string {
  return `contents/${folder}?ref=${branch}`;
}

// A span of instants in GitHub's search syntax goes into a query as it is, except that every character outside
// the unreserved set is escaped and a colon is not, so the address a test reads is the span a person would type.
// Every span is built from a day this code validated, never from text a page said.
function escapeSpan(span: string): string {
  return encodeURIComponent(span).replaceAll("%3A", ":");
}

/** The repository-relative address of one page of a route, of members created inside `created` when one is named. */
export function pageAddress(route: string, page: number, created: string | null = null): string {
  const query = created === null ? "" : `created=${escapeSpan(created)}&`;
  return `${route}?${query}per_page=${PAGE_SIZE}&page=${page}`;
}

/** The address that counts the members of a route created inside a span: one search of one member, whose count is the answer. */
export function countAddress(route: string, created: string): string {
  return `${route}?created=${escapeSpan(created)}&per_page=1`;
}

/** The address of one member of a route. */
export function memberAddress(route: string, id: string): string {
  return `${route}/${id}`;
}

/** The number of the last page a first page's count names: 0 when the count is 0. */
export function lastPageOf(count: number): number {
  return Math.ceil(count / PAGE_SIZE);
}
