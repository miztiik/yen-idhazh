/** Does an error mean what the plan says it means, read from its class, its status and two closed headers and never from its text? */
import { describe, expect, test } from "bun:test";
import type { GardenerFault } from "@idhazh/common-contracts";
import { classifyError, faultOf, ERROR_CAUSES } from "../src/classify-task-error";
import type { ErrorCause } from "../src/classify-task-error";
import {
  GithubApiError, GithubUnreachableError, ManualActionError, OverBudgetError, PathNotNamedError, TaskInputError,
} from "../src/declare-task-errors";

const withCode = (code: string) => Object.assign(new Error("a system error"), { code });

describe("an answer GitHub gives", () => {
  test.each<[number, ErrorCause]>([
    [404, "gone"], [410, "gone"],
    [409, "not-deletable"], [422, "not-deletable"],
    [429, "api-unavailable"], [500, "api-unavailable"], [502, "api-unavailable"], [503, "api-unavailable"], [504, "api-unavailable"],
    [400, "raised"], [401, "raised"], [599, "api-unavailable"], [600, "raised"],
  ])("%i is %s", (status, cause) => {
    expect(classifyError(new GithubApiError(status))).toBe(cause);
  });

  test.each<[string, Record<string, string>, ErrorCause]>([
    ["an exhausted rate limit", { "X-RateLimit-Remaining": "0" }, "api-unavailable"],
    ["the lower-case spelling", { "x-ratelimit-remaining": "0" }, "api-unavailable"],
    ["a mixed-case retry-after, whatever it says", { "rEtRy-AfTeR": "not parsed" }, "api-unavailable"],
    ["no header at all", {}, "raised"],
    ["a rate limit that remains", { "X-RateLimit-Remaining": "1" }, "raised"],
  ])("a 403 with %s", (_label, headers, cause) => {
    expect(classifyError(new GithubApiError(403, headers))).toBe(cause);
  });
});

describe("an error that is not an answer", () => {
  test.each([
    ["a connection GitHub never answered", new GithubUnreachableError()],
    ["a reset", withCode("ECONNRESET")],
    ["a refusal", withCode("ECONNREFUSED")],
    ["a name that does not resolve", withCode("ENOTFOUND")],
    ["a system timeout", withCode("ETIMEDOUT")],
    ["a timeout signal", new DOMException("The operation timed out", "TimeoutError")],
  ])("%s means the API is down", (_label, error) => {
    expect(classifyError(error)).toBe("api-unavailable");
  });

  test.each([
    ["a file the system refused", withCode("EACCES")],
    ["a file that is not there", withCode("ENOENT")],
    ["a cut-off body", new SyntaxError("Unexpected end of JSON input")],
    ["a missing key", new TypeError("undefined is not an object")],
    ["a refusal of bad input", new TaskInputError("a member's day is a YYYY-MM-DD day")],
    ["a listing that never named the path", new PathNotNamedError("not named")],
    ["a value nobody threw as an error", "ECONNRESET"],
    ["nothing", null],
  ])("%s is a code defect", (_label, error) => {
    expect(classifyError(error)).toBe("raised");
  });

  test("text that says a status or a code is never read", () => {
    expect(classifyError(new Error("HTTP 429 Too Many Requests: ECONNRESET"))).toBe("raised");
    expect(classifyError(new TaskInputError("404 Not Found"))).toBe("raised");
  });

  test("only the typed named refusal needs manual action", () => {
    const refusal = new ManualActionError("the data needs a person's decision");

    expect(classifyError(refusal)).toBe("manual-action");
    expect(classifyError(new TaskInputError(refusal.message))).toBe("raised");
  });
});

describe("the download budget", () => {
  test.each<[string, number, ErrorCause]>([
    ["a wake with room takes it", 900_000, "budget-spent"],
    ["exactly the budget", 1_048_576, "budget-spent"],
    ["larger than the whole budget", 1_048_577, "raised"],
  ])("%s", (_label, needed, cause) => {
    expect(classifyError(new OverBudgetError({ needed, room: 100_000, budget: 1_048_576 }))).toBe(cause);
  });

  test("says what the fetch would download and what is left, with thousands separators", () => {
    const spent = new OverBudgetError({ needed: 1_048_577, room: -5, budget: 1_048_576 });

    expect(spent.message).toBe("the fetch would download 1,048,577 bytes, and 0 of the shard's 1,048,576 are left");
    expect(spent).not.toBeInstanceOf(TaskInputError);
  });
});

describe("the fault a stop records", () => {
  test.each<[ErrorCause, GardenerFault]>([
    ["api-unavailable", "api-unavailable"], ["manual-action", "manual-action"], ["raised", "raised"],
    ["budget-spent", "raised"], ["gone", "raised"], ["not-deletable", "raised"],
  ])("%s stops with the fault %s", (cause, fault) => {
    expect(faultOf(cause)).toBe(fault);
  });

  test("every cause names one", () => {
    expect(ERROR_CAUSES.map(faultOf)).toHaveLength(ERROR_CAUSES.length);
  });
});
