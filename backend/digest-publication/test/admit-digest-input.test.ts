/** Does admission bind worker evidence to the authenticated source attempt? */
import { expect, test } from "bun:test";
import { admitDigestInput } from "../src/admit-digest-input";
import { DATE, selectedArticle, selection, shard, workerPayloads } from "./read-worker-fixtures";

test("joins the selected work only to its authenticated run, attempt and revision", () => {
  const selected = selectedArticle(1);
  const input = {
    source: { runId: "17", attempt: 1, revision: "a".repeat(40) },
    selection: selection([selected]),
    dispatchCount: 1,
    accountingDate: DATE,
    completedShards: [shard(0, workerPayloads(selected))],
  };
  const admitted = admitDigestInput(input);
  expect(admitted.workers.items[0]?.selected.item_id).toBe(selected.item_id);
  for (const source of [
    { ...input.source, runId: "18" },
    { ...input.source, attempt: 2 },
    { ...input.source, revision: "b".repeat(40) },
  ]) {
    expect(() => admitDigestInput({ ...input, source })).toThrow("authenticated source attempt");
  }
});
