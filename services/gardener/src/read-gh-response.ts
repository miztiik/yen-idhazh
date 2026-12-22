/** What did `gh api --include` answer: an HTTP status with its headers and body, or no HTTP answer at all? */
import { GithubApiError, GithubUnreachableError } from "./declare-task-errors";

// `gh` prints an HTTP answer as its status line, its headers, a blank line and the body, for an error status
// too, and exits non-zero for one. When no connection was made there is no status line at all. So a failure is
// told apart by the framing alone - an HTTP status, or none - and never by anything the failure said.

/** One finished `gh` call: what it printed to standard output, how it exited, and whether the caller's timeout killed it. */
export type GhRun = (args: readonly string[]) => Promise<Readonly<{ stdout: string; code: number; timedOut: boolean }>>;

export type GhAnswer = Readonly<{ status: number; headers: Readonly<Record<string, string>>; body: string }>;

const STATUS_LINE = /^HTTP\/\d(?:\.\d)? (\d{3})(?: .*)?$/;
const HEADER_LINE = /^([A-Za-z0-9-]+):[ \t]*(.*?)[ \t]*$/;

// `gh` exits with 4 when it has no authentication to make the call with: a defect in the job's setup, not an API that is down.
const GH_NEEDS_AUTHENTICATION = 4;

/** The HTTP answer in what `gh api --include` printed, or null when it printed none. Header names are lower-cased. */
export function parseGhAnswer(output: string): GhAnswer | null {
  const [head = "", ...rest] = output.split(/\r?\n\r?\n/);
  const [first = "", ...headerLines] = head.split(/\r?\n/);
  const status = STATUS_LINE.exec(first);
  if (status === null) return null;
  const headers: Record<string, string> = {};
  for (const line of headerLines) {
    const found = HEADER_LINE.exec(line);
    if (found !== null) headers[(found[1] ?? "").toLowerCase()] = found[2] ?? "";
  }
  return { status: Number(status[1]), headers, body: rest.join("\n\n") };
}

// The two headers GitHub's API asks every caller for, spelled once.
const API_HEADERS = ["-H", "Accept: application/vnd.github+json", "-H", "X-GitHub-Api-Version: 2022-11-28"] as const;

// One call through `gh`, answered by its 2xx or raised as the typed error its framing names.
async function callGithub(run: GhRun, method: "GET" | "DELETE", endpoint: string): Promise<GhAnswer> {
  const done = await run(["api", "--include", ...(method === "GET" ? [] : ["-X", method]), ...API_HEADERS, endpoint]);
  if (done.timedOut) throw new GithubUnreachableError();
  const answer = parseGhAnswer(done.stdout);
  if (answer === null) {
    if (done.code === GH_NEEDS_AUTHENTICATION) throw new Error("gh has no authentication for this call");
    throw done.code === 0 ? new Error("gh printed no HTTP answer") : new GithubUnreachableError();
  }
  if (answer.status < 200 || answer.status >= 300) throw new GithubApiError(answer.status, answer.headers);
  return answer;
}

/**
 * One GET of a repository-relative endpoint through `gh`, decoded. An HTTP error status raises a
 * `GithubApiError` carrying the status and headers and never the body; no answer at all raises a
 * `GithubUnreachableError`; a body that is not JSON is a defect.
 */
export async function readGithubJson(run: GhRun, endpoint: string): Promise<unknown> {
  const answer = await callGithub(run, "GET", endpoint);
  try {
    return JSON.parse(answer.body);
  } catch {
    throw new Error("GitHub's answer was not JSON");
  }
}

/**
 * One DELETE of a repository-relative endpoint through `gh`. A 2xx returns nothing; every other way a call can end
 * raises the typed error `readGithubJson` raises for it, so one table of what GitHub's answers mean is read for both.
 */
export async function deleteGithubResource(run: GhRun, endpoint: string): Promise<void> {
  await callGithub(run, "DELETE", endpoint);
}

/** A `GhRun` over the `gh` CLI: an argument array, never a shell, ended by `timeoutMs` and by the caller's signal. */
export function createGhRunner(options: { timeoutMs: number; signal?: AbortSignal; env?: Readonly<Record<string, string | undefined>> }): GhRun {
  return async args => {
    const timeout = AbortSignal.timeout(options.timeoutMs);
    const child = Bun.spawn(["gh", ...args], {
      env: { ...(options.env ?? process.env) } as Record<string, string>,
      stdin: "ignore", stdout: "pipe", stderr: "pipe",
      signal: options.signal === undefined ? timeout : AbortSignal.any([timeout, options.signal]),
    });
    const [stdout, , code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { stdout, code, timedOut: timeout.aborted };
  };
}
