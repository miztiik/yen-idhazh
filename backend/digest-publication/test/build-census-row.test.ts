/** Does the census keep sealed evidence and classify unfinished work? */
import { describe, expect, test } from "bun:test";
import { deriveSummaryOutputDigest } from "@idhazh/common-contracts/schemas/summary";
import { buildCensusRow } from "../src/build-census-row";
import { flattenCensusCalls } from "../src/flatten-census-calls";
import { readDigestWorkerItems } from "../src/read-digest-worker-items";
import { DATE, RUN_ID, jsonBytes, selectedArticle, selection, shard, workerPayloads } from "./read-worker-fixtures";

const chosen = selectedArticle(1);
function admitted(members: ReturnType<typeof workerPayloads>) {
  return readDigestWorkerItems({
    selection: selection([chosen]), dispatchCount: 1, accountingDate: DATE,
    completedShards: members.length ? [shard(0, members)] : [],
  }).items[0]!;
}
function row(item: ReturnType<typeof admitted>) {
  return buildCensusRow({ item, date: DATE, runId: RUN_ID });
}

describe("digest census", () => {
  test("keeps a missing worker in the denominator as not attempted", () => {
    const result = row(admitted([]));
    expect([result.item_id, result.stage, result.outcome, result.code, result.machine_shard])
      .toEqual([chosen.item_id, "plan", "failed", "not_attempted", null]);
    expect([result.section_ids, result.tags]).toEqual([null, null]);
  });

  test("preserves sealed worker evidence", () => {
    const item = admitted(workerPayloads(chosen));
    const result = row(item);
    expect(result).toEqual(item.health!);
    expect(result.machine_job).toBe("work");
  });

  test("reconstructs the summary row when no health row was sealed", () => {
    const item = admitted(workerPayloads(chosen).filter(member => !member.name.endsWith(".health.json")));
    const result = row(item);
    expect([result.stage, result.outcome, result.article_kind, result.summary_words])
      .toEqual(["publish", "ok", "report", 9]);
    expect([result.section_ids, result.tags]).toEqual([["world"], ["policy"]]);
    expect(result.model_calls).toBeNull();
  });

  test("classifies an untyped fetch failure rather than publishing it", () => {
    const members = workerPayloads(chosen).filter(member => member.name.endsWith(".article.json"))
      .map(member => {
        const article = JSON.parse(new TextDecoder().decode(member.bytes));
        return { ...member, bytes: jsonBytes({
          ...article, status: "fetch_failed", failure_detail: "HTTP 429", text: null,
        }) };
      });

    const result = row(admitted(members));
    expect([result.stage, result.outcome, result.code]).toEqual(["fetch", "failed", "http_rate_limited"]);
  });

  test("preserves returned call evidence on a typed summary refusal", () => {
    const members = workerPayloads(chosen).filter(member => !member.name.endsWith(".health.json"))
      .map(member => {
        if (!member.name.endsWith(".summary.json")) return member;
        const summary = JSON.parse(new TextDecoder().decode(member.bytes));
        return { ...member, bytes: jsonBytes({
          ...summary, title: null, summary: null, output_digest: deriveSummaryOutputDigest(null),
          status: "failed", failure_code: "summary_too_short", failure_detail: "= Too short",
          input_tokens: 100, cached_tokens: 20, output_tokens: 4, prefill_ms: 100, decode_ms: 200,
          call_2: {
            kind: "summarize", input_tokens: 100, cached_tokens: 20, output_tokens: 4,
            prefill_ms: 100, decode_ms: 200,
          },
        }) };
      });
    const result = row(admitted(members));
    expect([result.stage, result.outcome, result.code, result.detail])
      .toEqual(["summarize", "failed", "summary_too_short", "Too short"]);
    expect([result.model_calls, result.summary_kind, result.summary_input_tokens, result.summary_cached_tokens])
      .toEqual([1, "summarize", 100, 20]);
  });

  test("files each actual call in its own slot", () => {
    const calls = flattenCensusCalls(null, {
      kind: "summarize", input_tokens: 4000, cached_tokens: 107, output_tokens: 10,
      prefill_ms: 1000, decode_ms: 2000,
    });
    expect(calls).toMatchObject({
      model_calls: 1, label_kind: null, label_input_tokens: null, label_cached_tokens: null,
      summary_kind: "summarize", summary_input_tokens: 4000, summary_cached_tokens: 107,
    });
    expect(Object.keys(calls)).toHaveLength(7);
  });
});
