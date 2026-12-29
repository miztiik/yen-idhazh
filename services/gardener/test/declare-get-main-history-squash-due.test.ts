/** Does the history check's reply carry exactly the due answer's fields, in the order the step-output lines name them? */
import { expect, test } from "bun:test";
import { GetMainHistorySquashDueResultSchema } from "../src/declare-get-main-history-squash-due";
import { GARDENER_SCHEMA_VERSION } from "../src/declare-gardener-protocol";
import { formatMainHistorySquashDueOutputs } from "../src/format-main-history-squash-due-outputs";
import type { MainHistorySquashDue } from "../src/get-main-history-squash-due";

const ANSWER: MainHistorySquashDue = {
  due: false, keep_days: 60, today: "2026-12-21", boundary: "2026-10-22", last_run: null, lifecycle_status: "paused",
};

test("the reply is the answer's fields after the version and status, named and ordered as the step outputs are", () => {
  const reply = GetMainHistorySquashDueResultSchema.parse({ version: GARDENER_SCHEMA_VERSION, status: "checked", ...ANSWER });
  const [version, status, ...fields] = Object.keys(GetMainHistorySquashDueResultSchema.shape);

  expect([version, status]).toEqual(["version", "status"]);
  expect(fields).toEqual(Object.keys(ANSWER));
  expect(formatMainHistorySquashDueOutputs(reply).map(line => line.split("=")[0])).toEqual(fields);
});
