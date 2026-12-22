/** Does one repository-relative path become one GET or one DELETE of the run's repository, with no token in it and a member already gone counted as deleted? */
import { describe, expect, test } from "bun:test";
import { classifyError } from "../src/classify-task-error";
import type { ErrorCause } from "../src/classify-task-error";
import { countPagesRead, createGhCollectionApi } from "../src/create-github-collection-api";
import { GithubApiError, GithubUnreachableError, TaskInputError } from "../src/declare-task-errors";
import { deleteGithubResource } from "../src/read-gh-response";
import { removeCollectionMember } from "../src/remove-collection-member";
import { REPOSITORY, framed, serveGithub } from "./build-github-replies";
import type { Refusal } from "./build-github-replies";

const HEADERS = ["-H", "Accept: application/vnd.github+json", "-H", "X-GitHub-Api-Version: 2022-11-28"];

describe("the API of one repository", () => {
  test("addresses the repository itself with an empty path, and anything else beneath it", async () => {
    const github = serveGithub({ answers: { "": { id: 1 }, "actions/runs?per_page=1": { total_count: 0 } } });
    const api = createGhCollectionApi({ run: github.run, repository: REPOSITORY });

    expect(await api.read("")).toEqual({ id: 1 });
    expect(await api.read("actions/runs?per_page=1")).toEqual({ total_count: 0 });
    expect(github.calls.map(call => call.at(-1))).toEqual([`repos/${REPOSITORY}`, `repos/${REPOSITORY}/actions/runs?per_page=1`]);
  });

  test("runs gh as an argument array: a GET names no method, a DELETE names its own, and neither carries a token", async () => {
    const github = serveGithub({ answers: { "actions/artifacts?per_page=100&page=1": { total_count: 0, artifacts: [] } } });
    const api = createGhCollectionApi({ run: github.run, repository: REPOSITORY });

    await api.read("actions/artifacts?per_page=100&page=1");
    await api.remove("actions/artifacts/9472586501");

    expect(github.calls).toEqual([
      ["api", "--include", ...HEADERS, `repos/${REPOSITORY}/actions/artifacts?per_page=100&page=1`],
      ["api", "--include", "-X", "DELETE", ...HEADERS, `repos/${REPOSITORY}/actions/artifacts/9472586501`],
    ]);
    expect(github.removed).toEqual(["actions/artifacts/9472586501"]);
    expect(JSON.stringify(github.calls).toLowerCase()).not.toContain("token");
    expect(JSON.stringify(github.calls).toLowerCase()).not.toContain("authorization");
  });

  test.each(["not-a-slug", "account/name/extra", "../../etc", "account/", "/name", "a/..", "./name", "acc ount/name", "account/na?me", ""])(
    "a repository of %j is refused before any call is built",
    repository => {
      const github = serveGithub();

      expect(() => createGhCollectionApi({ run: github.run, repository })).toThrow(TaskInputError);
      expect(() => createGhCollectionApi({ run: github.run, repository })).toThrow("account/name");
      expect(github.calls).toEqual([]);
    },
  );

  test("counts the pages read through it and never a delete", async () => {
    const github = serveGithub({ answers: { a: { n: 1 }, b: { n: 2 } } });
    const counted = countPagesRead(createGhCollectionApi({ run: github.run, repository: REPOSITORY }));

    await counted.api.read("a");
    await counted.api.read("b");
    await counted.api.remove("actions/runs/5");

    expect(counted.pages()).toBe(2);
  });
});

describe("a DELETE through gh", () => {
  test("returns nothing for the 204 GitHub answers with", async () => {
    await expect(deleteGithubResource(async () => ({ stdout: framed(204, ""), code: 0, timedOut: false }), "repos/a/b/actions/runs/1")).resolves.toBeUndefined();
  });

  test("reads a 204 whose headers end without a blank line, as it may be framed with no body at all", async () => {
    await expect(deleteGithubResource(async () => ({ stdout: "HTTP/2.0 204 No Content\r\nDate: x\r\n", code: 0, timedOut: false }), "e")).resolves.toBeUndefined();
  });

  test.each<[string, ErrorCause, Refusal]>([
    ["a 404", "gone", 404],
    ["a 410", "gone", 410],
    ["a 409", "not-deletable", 409],
    ["a 422", "not-deletable", 422],
    ["a 403 with the rate limit spent", "api-unavailable", { status: 403, headers: ["X-RateLimit-Remaining: 0"] }],
    ["a 403 that asks to retry", "api-unavailable", { status: 403, headers: ["Retry-After: 60"] }],
    ["a 429", "api-unavailable", 429],
    ["a 503", "api-unavailable", 503],
    ["an ordinary 403", "raised", 403],
    ["a 401", "raised", 401],
  ])("%s means %s, read by the one classifier every caller reads", async (_label, cause, refusal) => {
    const github = serveGithub({ refusing: { "actions/runs/1": refusal } });
    const failure = await createGhCollectionApi({ run: github.run, repository: REPOSITORY }).remove("actions/runs/1").catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(GithubApiError);
    expect(classifyError(failure)).toBe(cause);
  });

  test("with no answer at all is an unreachable API, and a timeout too", async () => {
    for (const run of [async () => ({ stdout: "", code: 1, timedOut: false }), async () => ({ stdout: "", code: 1, timedOut: true })]) {
      expect(await deleteGithubResource(run, "e").catch((error: unknown) => error)).toBeInstanceOf(GithubUnreachableError);
    }
  });
});

describe("removing a member", () => {
  test.each([404, 410])("a member GitHub answers %i for is already gone, which counts as deleted", async status => {
    const github = serveGithub({ refusing: { "actions/artifacts/5": status } });

    await expect(removeCollectionMember(createGhCollectionApi({ run: github.run, repository: REPOSITORY }), "actions/artifacts/5")).resolves.toBeUndefined();
    expect(github.calls).toHaveLength(1);
  });

  test.each<[string, Refusal]>([
    ["a 422, which the pass records as a member GitHub will not delete", 422], ["a 409", 409], ["a 403", 403], ["a 503", 503], ["a 429", 429],
  ])("%s goes to the pass that asked", async (_label, refusal) => {
    const github = serveGithub({ refusing: { "actions/artifacts/5": refusal } });

    await expect(removeCollectionMember(createGhCollectionApi({ run: github.run, repository: REPOSITORY }), "actions/artifacts/5")).rejects.toBeInstanceOf(GithubApiError);
  });

  test("an error that is no answer from GitHub is not mistaken for a member that is gone", async () => {
    await expect(removeCollectionMember({ read: async () => ({}), remove: async () => { throw new Error("a defect in this code"); } }, "x")).rejects.toThrow("a defect");
  });
});
