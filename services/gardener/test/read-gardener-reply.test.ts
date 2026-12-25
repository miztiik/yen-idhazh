/** Does the owner tell a child's crash from the refusals the Gardener words itself? */
import { expect, test } from "bun:test";
import { z } from "zod";
import { GARDENER_SCHEMA_VERSION } from "../src/declare-gardener-protocol";
import { readGardenerReply } from "../src/read-gardener-reply";
import { reportGardenerFailure } from "../src/report-gardener-failure";

const Result = z.strictObject({ done: z.boolean() });

test("the shared listener's own 500 ends the run as a crash, not as a bad reply", () => {
  let failure: unknown;
  try {
    readGardenerReply(500, { code: "API_OPERATION_FAILED" }, Result);
  } catch (error) {
    failure = error;
  }
  expect(reportGardenerFailure(failure, ".")).toEqual({ line: "GARDENER_TASK_FAILED Error", exitCode: 1 });
});

test("a refusal the Gardener words with status 500 stays a refusal", () => {
  const unconfirmed = {
    version: GARDENER_SCHEMA_VERSION, status: "refused", code: "UNCONFIRMED", candidate_commit: "a".repeat(40),
  };
  expect(readGardenerReply(500, unconfirmed, Result)).toMatchObject({ code: "UNCONFIRMED" });
});
