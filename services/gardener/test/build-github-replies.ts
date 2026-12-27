/** Which recorded `gh api` replies do the collection tests serve, framed the way `gh` prints them, and which requests did the code under test make? */
import type { GhRun } from "../src/read-gh-response";

export const REPOSITORY = "account/name";
export const ENVIRONMENT = { GITHUB_REPOSITORY: REPOSITORY } as const;

const REASONS: Readonly<Record<number, string>> = {
  200: "OK", 204: "No Content", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 409: "Conflict", 410: "Gone",
  422: "Unprocessable Entity", 429: "Too Many Requests", 502: "Bad Gateway", 503: "Service Unavailable",
};

/** An answer as `gh api --include` prints it: the status line, the headers, a blank line and the body. */
export function framed(status: number, body: string, headers: readonly string[] = []): string {
  return `HTTP/2.0 ${status} ${REASONS[status] ?? "Status"}\r\n${["Content-Type: application/json; charset=utf-8", ...headers].join("\r\n")}\r\n\r\n${body}`;
}

/** What GitHub refuses a request with: its status, and any header that tells a rate limit from a refusal. */
export type Refusal = number | Readonly<{ status: number; headers: readonly string[] }>;

export type ServeOptions = Readonly<{
  /** The body of the 200 each repository-relative path answers with. An empty path is the repository itself. */
  answers?: Readonly<Record<string, unknown>>;
  /** Answers a path no recorded answer names, or undefined for one nobody recorded. */
  answer?: (path: string) => unknown;
  /** Paths GitHub refuses, for a GET and for a DELETE alike. */
  refusing?: Readonly<Record<string, Refusal>>;
  /** Called when a DELETE is accepted, so a test can let a collection shrink under the walk. */
  onRemove?: (path: string) => void;
}>;

export type Served = Readonly<{
  run: GhRun;
  /** Every GET asked, as repository-relative paths in the order asked. */
  read: string[];
  /** Every DELETE GitHub accepted, as repository-relative paths in the order asked. */
  removed: string[];
  /** The whole argument array of every call, for what a test asserts about the command itself. */
  calls: (readonly string[])[];
}>;

const PREFIX = `repos/${REPOSITORY}`;

function pathOf(endpoint: string): string {
  if (endpoint === PREFIX) return "";
  if (!endpoint.startsWith(`${PREFIX}/`)) throw new Error("a call asked for an address outside the repository");
  return endpoint.slice(PREFIX.length + 1);
}

/** A `gh` that answers the recorded replies and nothing else, and says what it was asked. No network is touched. */
export function serveGithub(options: ServeOptions = {}): Served {
  const read: string[] = [];
  const removed: string[] = [];
  const calls: (readonly string[])[] = [];
  const run: GhRun = async args => {
    calls.push(args);
    const path = pathOf(args.at(-1) ?? "");
    const method = args.includes("DELETE") ? "DELETE" : "GET";
    if (method === "GET") read.push(path);
    const refusal = options.refusing?.[path];
    if (refusal !== undefined) {
      const { status, headers } = typeof refusal === "number" ? { status: refusal, headers: [] } : refusal;
      return { stdout: framed(status, '{"message":"refused"}', headers), code: 1, timedOut: false };
    }
    if (method === "DELETE") {
      removed.push(path);
      options.onRemove?.(path);
      return { stdout: framed(204, ""), code: 0, timedOut: false };
    }
    const body = options.answers !== undefined && Object.hasOwn(options.answers, path) ? options.answers[path] : options.answer?.(path);
    if (body === undefined) throw new Error(`no answer was recorded for ${JSON.stringify(path)}`);
    return { stdout: framed(200, JSON.stringify(body)), code: 0, timedOut: false };
  };
  return { run, read, removed, calls };
}

export type ArtifactCells = Readonly<{ id: number; name: string; size_in_bytes: number; created_at: string; expired: boolean }>;
export type RunCells = Readonly<{ id: number; name: string; created_at: string; status: string }>;

export const artifact = (id: number, createdAt: string, size = 1000): ArtifactCells => ({
  id, name: `artifact-${id}`, size_in_bytes: size, created_at: createdAt, expired: false,
});

export const workflowRun = (id: number, createdAt: string): RunCells => ({ id, name: "ci", created_at: createdAt, status: "completed" });

/** The repository's own answer: the day it was created is the one cell the first walks read. */
export const repositoryCreated = (createdAt = "2026-08-20T10:00:00Z") => ({ id: 1, full_name: REPOSITORY, created_at: createdAt });

export const PAGE = 100;

/** Pages of `members` as GitHub serves them: `total` is what the first page says and every page repeats. */
export function pagesOf(address: (page: number) => string, key: "artifacts" | "workflow_runs", members: readonly unknown[], total = members.length): Record<string, unknown> {
  const pages: Record<string, unknown> = {};
  const last = Math.max(1, Math.ceil(members.length / PAGE));
  for (let page = 1; page <= last + 1; page += 1) {
    pages[address(page)] = { total_count: total, [key]: members.slice((page - 1) * PAGE, page * PAGE) };
  }
  return pages;
}

export const artifactAddress = (page: number): string => `actions/artifacts?per_page=100&page=${page}`;
export const searchAddress = (span: string, page = 1): string => `actions/runs?created=${span}&per_page=100&page=${page}`;
export const workflowsAddress = "actions/workflows?per_page=100&page=1";
export const mainWorkflowsAddress = "contents/.github/workflows?ref=main";
export const branchesAddress = (page = 1): string => `branches?per_page=100&page=${page}`;
export const workflowRunsAddress = (id: number): string => `actions/workflows/${id}/runs?per_page=100&page=1`;

/** A run as GitHub lists a branch's: ended, on a branch of this repository, unless `changes` says otherwise. */
export const branchRun = (id: number, branch: string, changes: Record<string, unknown> = {}) => ({
  ...workflowRun(id, "2026-09-10T12:00:00Z"), head_branch: branch, repository: { id: 1 }, head_repository: { id: 1 }, ...changes,
});

/**
 * The recorded answers of a leftover walk: the workflows GitHub lists by path, ids counted from 1; the workflow
 * files main holds; the branches; and the runs of each stray workflow by its id.
 */
export function leftoverAnswers(world: {
  listed: readonly string[]; onMain: readonly string[]; branches: readonly string[]; runs?: Readonly<Record<number, readonly unknown[]>>;
}): Record<string, unknown> {
  return {
    [workflowsAddress]: { total_count: world.listed.length, workflows: world.listed.map((path, index) => ({ id: index + 1, path })) },
    [mainWorkflowsAddress]: world.onMain.map(path => ({ path })),
    [branchesAddress()]: world.branches.map(name => ({ name })),
    ...Object.fromEntries(Object.entries(world.runs ?? {}).map(([id, runs]) => [workflowRunsAddress(Number(id)), { total_count: runs.length, workflow_runs: runs }])),
  };
}
export const daySpan = (day: string): string => `${day}T00:00:00Z..${day}T23:59:59Z`;
export const hourSpan = (day: string, hour: number): string => `${day}T${String(hour).padStart(2, "0")}:00:00Z..${day}T${String(hour).padStart(2, "0")}:59:59Z`;
export const countThrough = (day: string): string => `actions/runs?created=%3C%3D${day}T23:59:59Z&per_page=1`;

/** The runs of one UTC day as a search lists them: the newest first, so ids and instants fall as the list goes on. */
export function runsOfDay(day: string, count: number, firstId: number, hour = 12): RunCells[] {
  return Array.from({ length: count }, (_unused, index) => {
    const minute = String(59 - Math.floor(index / 60)).padStart(2, "0");
    const second = String(59 - (index % 60)).padStart(2, "0");
    return workflowRun(firstId + count - index, `${day}T${String(hour).padStart(2, "0")}:${minute}:${second}Z`);
  });
}

/** The recorded pages of a search of one whole UTC day. */
export const dayPages = (day: string, runs: readonly RunCells[], total = runs.length): Record<string, unknown> => (
  pagesOf(page => searchAddress(daySpan(day), page), "workflow_runs", runs, total)
);

/**
 * A day GitHub counts at 1,001, one more than a search returns: its own answer, which is dropped, and an answer for
 * each of its 24 hours holding `perHour[hour]` runs, ids `hour * 1000 + n`, so every run is told by its hour.
 */
export function crowdedDayAnswers(day: string, perHour: Readonly<Record<number, number>>): Record<string, unknown> {
  const hours = Array.from({ length: 24 }, (_unused, hour) => {
    const runs = runsOfDay(day, perHour[hour] ?? 0, hour * 1000, hour);
    return [searchAddress(hourSpan(day, hour)), { total_count: runs.length, workflow_runs: runs }] as const;
  });
  return { [searchAddress(daySpan(day))]: { total_count: 1001, workflow_runs: runsOfDay(day, PAGE, 900_000) }, ...Object.fromEntries(hours) };
}

const FIRST_ARTIFACT_ID = 9_000_000_000;

/**
 * 313 artifacts, oldest first, as a repository's oldest end looked on 2026-10-05: six on 2026-08-22, three on
 * 2026-08-23, one on 2026-08-24, three on 2026-09-16, and then fifteen a day from 2026-09-16 on. GitHub lists them
 * by id, newest first, so pages 1 to 3 hold 100 each and page 4 holds the oldest 13.
 */
export function oldestFirstArtifacts(): ArtifactCells[] {
  const days = ["2026-08-22", "2026-08-22", "2026-08-22", "2026-08-22", "2026-08-22", "2026-08-22", "2026-08-23", "2026-08-23", "2026-08-23", "2026-08-24"];
  return Array.from({ length: 313 }, (_unused, index) => {
    const day = days[index] ?? new Date(Date.parse("2026-09-16T00:00:00Z") + Math.floor((index - 10) / 15) * 86_400_000).toISOString().slice(0, 10);
    const hour = String(index < 10 ? index : (index - 10) % 15).padStart(2, "0");
    return artifact(FIRST_ARTIFACT_ID + index * 10, `${day}T${hour}:00:00Z`, 100 + index);
  });
}

/** The recorded pages of a shelf of artifacts: GitHub lists the newest first. */
export const artifactPages = (oldestFirst: readonly ArtifactCells[], total = oldestFirst.length): Record<string, unknown> => (
  pagesOf(artifactAddress, "artifacts", [...oldestFirst].reverse(), total)
);
