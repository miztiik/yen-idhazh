/** Is every way `gh api` can end told apart by its HTTP framing alone, so that no error is classified by what it said? */
import { describe, expect, test } from "bun:test";
import { classifyError } from "../src/classify-task-error";
import type { ErrorCause } from "../src/classify-task-error";
import { GithubApiError, GithubUnreachableError, TaskInputError } from "../src/declare-task-errors";
import { createGhTreeReader } from "../src/read-github-tree";
import { createGhRunner, parseGhAnswer, readGithubJson } from "../src/read-gh-response";
import type { GhRun } from "../src/read-gh-response";

// `gh api --include` as it printed, recorded here as literals: the status line, headers, a blank line, the body.
const answer = (status: string, headers: string[], body: string) => `HTTP/2.0 ${status}\r\n${headers.join("\r\n")}\r\n\r\n${body}`;
const OK = answer("200 OK", ["Content-Type: application/json; charset=utf-8", "X-RateLimit-Remaining: 4999"], '{"sha":"x","tree":[],"truncated":false}');
const ran = (stdout: string, code = 0, timedOut = false): GhRun => async () => ({ stdout, code, timedOut });
const whatItMeans = (run: GhRun) => readGithubJson(run, "repos/o/r/git/trees/t").then(() => "answered", (error: unknown) => classifyError(error));

describe("an answer gh printed", () => {
  test("is its status, its headers with lower-cased names, and its body", () => {
    expect(parseGhAnswer(OK)).toEqual({
      status: 200, headers: { "content-type": "application/json; charset=utf-8", "x-ratelimit-remaining": "4999" },
      body: '{"sha":"x","tree":[],"truncated":false}',
    });
  });

  test("keeps a body that holds a blank line whole, and reads a bare line feed as well as CR LF", () => {
    expect(parseGhAnswer("HTTP/1.1 404 Not Found\nA: b\n\none\n\ntwo")).toEqual({ status: 404, headers: { a: "b" }, body: "one\n\ntwo" });
  });

  test.each([["a connection error gh printed instead"], ["Get \"https://x\": dial tcp: connection refused"], [""]])("%j is no HTTP answer", output => {
    expect(parseGhAnswer(output)).toBeNull();
  });
});

describe("a GET through gh", () => {
  test("returns the decoded JSON of a 2xx answer", async () => {
    expect(await readGithubJson(ran(OK), "repos/o/r/git/trees/t")).toEqual({ sha: "x", tree: [], truncated: false });
  });

  test("asks for the endpoint it was given, with the two headers GitHub's API wants, as an argument array", async () => {
    const asked: (readonly string[])[] = [];

    await readGithubJson(async args => { asked.push(args); return { stdout: OK, code: 0, timedOut: false }; }, "repos/o/r/git/trees/t");

    expect(asked).toEqual([[
      "api", "--include", "-H", "Accept: application/vnd.github+json", "-H", "X-GitHub-Api-Version: 2022-11-28", "repos/o/r/git/trees/t",
    ]]);
  });

  test.each<[string, GhRun, ErrorCause]>([
    ["a 404", ran(answer("404 Not Found", [], '{"message":"Not Found"}'), 1), "gone"],
    ["a 409", ran(answer("409 Conflict", [], "{}"), 1), "not-deletable"],
    ["a 502", ran(answer("502 Bad Gateway", [], ""), 1), "api-unavailable"],
    ["a 403 with the rate limit spent", ran(answer("403 Forbidden", ["X-RateLimit-Remaining: 0"], "{}"), 1), "api-unavailable"],
    ["an ordinary 403", ran(answer("403 Forbidden", [], "{}"), 1), "raised"],
    ["a 401", ran(answer("401 Unauthorized", [], "{}"), 1), "raised"],
    ["no connection at all", ran("", 1), "api-unavailable"],
    ["a timeout that killed gh", ran("", 1, true), "api-unavailable"],
    ["gh with no authentication", ran("", 4), "raised"],
    ["a 2xx whose body is cut off", ran(answer("200 OK", [], '{"sha":'), 0), "raised"],
    ["output that is no answer from a gh that succeeded", ran("hello", 0), "raised"],
  ])("%s is %s", async (_label, run, cause) => {
    expect(await whatItMeans(run)).toBe(cause);
  });

  test("an error status raises a typed error with the status and headers, and never the body", async () => {
    const refused = await readGithubJson(ran(answer("403 Forbidden", ["Retry-After: 60"], '{"message":"secret text"}'), 1), "x").catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(GithubApiError);
    expect((refused as GithubApiError).status).toBe(403);
    expect((refused as GithubApiError).headers["retry-after"]).toBe("60");
    expect((refused as Error).message).not.toContain("secret");
  });

  test("no connection raises the typed unreachable error", async () => {
    expect(await readGithubJson(ran("", 1), "x").catch((error: unknown) => error)).toBeInstanceOf(GithubUnreachableError);
  });
});

describe("the gh runner", () => {
  test("runs the gh program as an argument array and reports how it ended, with no network", async () => {
    const done = await createGhRunner({ timeoutMs: 60_000 })(["--version"]);

    expect(done.stdout).toStartWith("gh version");
    expect([done.code, done.timedOut]).toEqual([0, false]);
  });
});

describe("the tree reader", () => {
  const TREE = "c".repeat(40);
  const environment = { GITHUB_REPOSITORY: "account/name" };

  test("asks for git/trees of the validated id in the repository the run belongs to", async () => {
    const asked: (readonly string[])[] = [];
    const reader = createGhTreeReader({ run: async args => { asked.push(args); return { stdout: OK, code: 0, timedOut: false }; }, env: environment });

    expect(await reader(TREE)).toEqual({ sha: "x", tree: [], truncated: false });
    expect(asked[0]?.at(-1)).toBe(`repos/account/name/git/trees/${TREE}`);
  });

  test.each(["", "main", "c".repeat(39), "C".repeat(40), `${TREE}/../x`, `${TREE}?x=1`])("refuses %j as a tree id before gh is run", async id => {
    let ranGh = false;
    const reader = createGhTreeReader({ run: async () => { ranGh = true; return { stdout: OK, code: 0, timedOut: false }; }, env: environment });

    await expect(reader(id)).rejects.toBeInstanceOf(TaskInputError);
    expect(ranGh).toBe(false);
  });

  test.each([[undefined, "GITHUB_REPOSITORY is not set"], ["name", "account/name"], ["a/b/c", "account/name"], ["../..", "account/name"], ["acc ount/name", "account/name"], ["a/..", "account/name"]])(
    "a repository of %j is refused before gh is run", async (repository, message) => {
      let ranGh = false;
      const reader = createGhTreeReader({
        run: async () => { ranGh = true; return { stdout: OK, code: 0, timedOut: false }; },
        env: repository === undefined ? {} : { GITHUB_REPOSITORY: repository },
      });

      await expect(reader(TREE)).rejects.toThrow(message);
      expect(ranGh).toBe(false);
    },
  );

  test("reads the repository when the first tree is asked for, so a reader costs nothing to build", () => {
    expect(() => createGhTreeReader({ run: ran(OK), env: {} })).not.toThrow();
  });
});
