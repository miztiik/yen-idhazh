/** Is a page of GitHub's REST answer read only when it is the documented shape, and does a refusal say nothing it read? */
import { describe, expect, test } from "bun:test";
import { TaskInputError } from "../src/declare-task-errors";
import {
  GITHUB_PAGE_REFUSALS, GithubPageRefused, dayOf, readArtifactPage, readArtifactsListed, readBranchRunPage, readPageCount, readRepositoryCreatedAt, readRunPage,
} from "../src/read-github-page";
import type { GithubPageRefusal } from "../src/read-github-page";

const ARTIFACT = { id: 9472586501, name: "bench-corpus", size_in_bytes: 1557, created_at: "2026-08-22T06:23:11Z", expired: false };
const RUN = { id: 32869125768, name: "ci", created_at: "2026-08-22T01:02:03Z", status: "completed" };

const refusalOf = (read: () => unknown): GithubPageRefusal | "none" => {
  try {
    read();
    return "none";
  } catch (failure) {
    if (!(failure instanceof GithubPageRefused)) throw failure;
    return failure.reason;
  }
};

describe("a page of artifacts", () => {
  test("is its members as validated records: the id as digits, the instant as it was said, the size and the name", () => {
    expect(readArtifactPage({ total_count: 1, artifacts: [ARTIFACT] })).toEqual([
      { id: "9472586501", created_at: "2026-08-22T06:23:11Z", size_bytes: 1557, label: "bench-corpus" },
    ]);
  });

  test("keeps the order the page listed its members in and reads past cells it has no use for", () => {
    const page = readArtifactPage({ total_count: 2, artifacts: [{ ...ARTIFACT, id: 5, extra: { nested: true } }, { ...ARTIFACT, id: 4 }] });

    expect(page.map(member => member.id)).toEqual(["5", "4"]);
  });

  test.each<[string, GithubPageRefusal, unknown]>([
    ["no object", "not-an-object", null],
    ["an array", "not-an-object", []],
    ["text", "not-an-object", "artifacts"],
    ["no key for its members", "members-missing", { total_count: 0 }],
    ["members that are not a list", "members-missing", { total_count: 0, artifacts: { 0: ARTIFACT } }],
    ["a member that is not an object", "member-not-an-object", { total_count: 1, artifacts: [7] }],
    ["a member that is null", "member-not-an-object", { total_count: 1, artifacts: [null] }],
    ["an id given as text", "id-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, id: "9472586501" }] }],
    ["an id of zero", "id-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, id: 0 }] }],
    ["a fractional id", "id-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, id: 1.5 }] }],
    ["an id past what a number holds exactly", "id-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, id: 2 ** 53 }] }],
    ["no id", "id-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, id: undefined }] }],
    ["no instant", "date-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, created_at: undefined }] }],
    ["a bare date", "date-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, created_at: "2026-08-22" }] }],
    ["an instant with an offset", "date-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, created_at: "2026-08-22T06:23:11+01:00" }] }],
    ["hour 24, which is the next day", "date-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, created_at: "2026-08-22T24:00:00Z" }] }],
    ["a day the calendar does not have", "date-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, created_at: "2026-02-30T00:00:00Z" }] }],
    ["an instant given as a number", "date-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, created_at: 1_790_000_000 }] }],
    ["no size", "size-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, size_in_bytes: undefined }] }],
    ["a negative size", "size-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, size_in_bytes: -1 }] }],
    ["a size given as text", "size-invalid", { total_count: 1, artifacts: [{ ...ARTIFACT, size_in_bytes: "1557" }] }],
  ])("%s is refused as %s", (_label, reason, answer) => {
    expect(refusalOf(() => readArtifactPage(answer))).toBe(reason);
  });

  test("a refusal is a rule broken, never the text that broke it", () => {
    const secret = "ghp_secretvalue0123456789";
    const refused = (() => {
      try {
        readArtifactPage({ total_count: 1, artifacts: [{ ...ARTIFACT, id: secret, name: secret, created_at: secret }] });
        return null;
      } catch (failure) {
        return failure;
      }
    })();

    expect(refused).toBeInstanceOf(GithubPageRefused);
    expect(refused).toBeInstanceOf(TaskInputError);
    expect(JSON.stringify([(refused as Error).message, (refused as GithubPageRefused).reason, (refused as GithubPageRefused).kind])).not.toContain(secret);
  });

  test("every word a refusal can carry is one of the closed list", () => {
    expect(new Set(GITHUB_PAGE_REFUSALS).size).toBe(GITHUB_PAGE_REFUSALS.length);
    expect(new Set(GITHUB_PAGE_REFUSALS)).toEqual(new Set([
      "not-an-object", "count-invalid", "members-missing", "member-not-an-object", "id-invalid", "date-invalid", "size-invalid",
      "path-invalid", "status-invalid", "branch-invalid", "repository-invalid",
    ]));
  });
});

describe("a page of runs", () => {
  test("is its members as validated records, with no size and a label when the run has a name", () => {
    expect(readRunPage({ total_count: 2, workflow_runs: [RUN, { ...RUN, id: 7, name: null }] })).toEqual([
      { id: "32869125768", created_at: "2026-08-22T01:02:03Z", label: "ci" },
      { id: "7", created_at: "2026-08-22T01:02:03Z", label: "" },
    ]);
  });

  test("reads an instant with a fraction of a second, which the API may spell", () => {
    expect(readRunPage({ total_count: 1, workflow_runs: [{ ...RUN, created_at: "2026-08-22T01:02:03.456Z" }] })[0]?.created_at).toBe("2026-08-22T01:02:03.456Z");
  });

  test.each<[string, GithubPageRefusal, unknown]>([
    ["the artifacts key where the runs key belongs", "members-missing", { total_count: 1, artifacts: [RUN] }],
    ["a run without an id", "id-invalid", { total_count: 1, workflow_runs: [{ ...RUN, id: null }] }],
    ["a run without an instant", "date-invalid", { total_count: 1, workflow_runs: [{ ...RUN, created_at: null }] }],
  ])("%s is refused as %s", (_label, reason, answer) => {
    expect(refusalOf(() => readRunPage(answer))).toBe(reason);
  });

  test.each<[string, GithubPageRefusal, Record<string, unknown>]>([
    ["no status", "status-invalid", { status: undefined }],
    ["a head branch that is not text", "branch-invalid", { head_branch: 7 }],
    ["no repository", "repository-invalid", { repository: undefined }],
    ["no head repository cell", "repository-invalid", { head_repository: undefined }],
  ])("a branch run with %s is refused as %s", (_label, reason, changes) => {
    const run = { ...RUN, head_branch: "main", repository: { id: 1 }, head_repository: { id: 1 }, ...changes };

    expect(refusalOf(() => readBranchRunPage({ total_count: 1, workflow_runs: [run] }))).toBe(reason);
  });
});

describe("the count of a search", () => {
  test("is a whole number from zero up", () => {
    expect(readPageCount({ total_count: 0 }, "runs")).toBe(0);
    expect(readPageCount({ total_count: 1001, workflow_runs: [] }, "runs")).toBe(1001);
  });

  test.each<[string, unknown]>([
    ["missing", {}], ["text", { total_count: "5" }], ["negative", { total_count: -1 }], ["fractional", { total_count: 0.5 }], ["null", { total_count: null }],
    ["past what a number holds exactly", { total_count: 2 ** 53 }],
  ])("%s is refused as count-invalid", (_label, answer) => {
    expect(refusalOf(() => readPageCount(answer, "artifacts"))).toBe("count-invalid");
  });

  test("a page's members are counted without being read, so a page whose members are never handed on need not be well formed", () => {
    expect(readArtifactsListed({ total_count: 99, artifacts: [1, "junk", null] })).toBe(3);
    expect(refusalOf(() => readArtifactsListed({ total_count: 99 }))).toBe("members-missing");
  });
});

describe("the repository's own answer", () => {
  test("says the instant it was created", () => {
    expect(readRepositoryCreatedAt({ id: 1, created_at: "2026-08-20T10:00:00Z" })).toBe("2026-08-20T10:00:00Z");
    expect(refusalOf(() => readRepositoryCreatedAt({ id: 1 }))).toBe("date-invalid");
    expect(refusalOf(() => readRepositoryCreatedAt([]))).toBe("not-an-object");
  });

  test("a day is read off the text of its instant, never built from a Date", () => {
    expect(dayOf("2026-09-17T23:59:59Z")).toBe("2026-09-17");
  });
});
