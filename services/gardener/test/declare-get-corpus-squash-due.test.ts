/** Does the history check's reply carry exactly the due answer's fields, in the order the step-output lines name them? */
import { expect, test } from "bun:test";
import { GetCorpusSquashDueResultSchema } from "../src/declare-get-corpus-squash-due";
import { GARDENER_SCHEMA_VERSION } from "../src/declare-gardener-protocol";
import { formatCorpusSquashDueOutputs } from "../src/format-corpus-squash-due-outputs";
import type { CorpusSquashDue } from "../src/get-corpus-squash-due";

const ANSWER: CorpusSquashDue = {
  due: false, keep_days: 60, today: "2026-12-21", boundary: "2026-10-22", last_run: null, lifecycle_status: "paused",
};

test("the reply is the answer's fields after the version and status, named and ordered as the step outputs are", () => {
  const reply = GetCorpusSquashDueResultSchema.parse({ version: GARDENER_SCHEMA_VERSION, status: "checked", ...ANSWER });
  const [version, status, ...fields] = Object.keys(GetCorpusSquashDueResultSchema.shape);

  expect([version, status]).toEqual(["version", "status"]);
  expect(fields).toEqual(Object.keys(ANSWER));
  expect(formatCorpusSquashDueOutputs(reply).map(line => line.split("=")[0])).toEqual(fields);
});
