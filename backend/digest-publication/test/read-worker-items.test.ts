import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { ARTICLE_VERSION } from "@idhazh/common-contracts/schemas/article";
import { readDigestWorkerItems } from "../src/read-digest-worker-items";
import {
  DATE, selectedArticle, selection, shard, workerPayloads, jsonBytes, pipelineInputs,
} from "./read-worker-fixtures";

describe("digest worker item admission", () => {
  test("uses the authoritative matrix and treats a missing assigned shard as unfinished work", () => {
    const first = selectedArticle(1, { worker: 0 });
    const trailing = selectedArticle(2, { worker: 2 });
    const result = readDigestWorkerItems({
      selection: selection([first, trailing]),
      dispatchCount: 3,
      accountingDate: DATE,
      completedShards: [
        shard(0, [
          ...workerPayloads(first),
          { name: "inputs.json", bytes: jsonBytes(pipelineInputs()) },
        ]),
      ],
    });

    expect(result.dispatchCount).toBe(3);
    expect(result.items.map(item => item.article?.item_id ?? null)).toEqual([first.item_id, null]);
    expect(result.failedItemIds).toEqual([trailing.item_id]);
    expect(result.inputsBytes).toEqual(jsonBytes(pipelineInputs()));
  });

  test("accepts the rank a worker saves, rounded to four decimals", () => {
    const zero = ["article_pass_rate", "substance_quality_score", "domain_diversity_penalty", "feed_diversity_penalty", "novelty_bonus"];
    const first = { ...selectedArticle(1), ratings: {
      base_article_score: 0.0174, marginal_score: 0.0174, recency_score: 0, feed_authority_score: 0.0174,
      adjustments: zero.map(term => ({ term, value: 0 })),
    } };
    // 0.0174 + 0.25 is 0.26739999999999997; the worker saves 0.2674.
    const worker = workerPayloads(first).map(member => member.name.endsWith(".article.json")
      ? { ...member, bytes: jsonBytes({ ...JSON.parse(new TextDecoder().decode(member.bytes)), rank_score: 0.2674 }) }
      : member);
    const result = readDigestWorkerItems({
      selection: { ...selection([first]), rank_offset: 0.25 }, dispatchCount: 1, accountingDate: DATE,
      completedShards: [shard(0, worker)],
    });
    expect(result.items[0]?.article?.rank_score).toBe(0.2674);
  });

  test("refuses output filed under the wrong shard or a foreign source", () => {
    const first = selectedArticle(1, { worker: 0 });
    const other = selectedArticle(2, { worker: 1 });
    expect(() => readDigestWorkerItems({
      selection: selection([first, other]),
      dispatchCount: 2,
      accountingDate: DATE,
      completedShards: [shard(0, workerPayloads(other))],
    })).toThrow("outside its selected shard");

    const foreign = workerPayloads(first).map(member => {
      if (!member.name.endsWith(".article.json")) return member;
      const article = JSON.parse(new TextDecoder().decode(member.bytes));
      article.source_id = "another-feed";
      return { ...member, bytes: jsonBytes(article) };
    });
    expect(() => readDigestWorkerItems({
      selection: selection([first]),
      dispatchCount: 1,
      accountingDate: DATE,
      completedShards: [shard(0, foreign)],
    })).toThrow("source, URL, or rank");
  });

  test("requires identical shared pipeline input bytes across completed shards", () => {
    const first = selectedArticle(1, { worker: 0 });
    const second = selectedArticle(2, { worker: 1 });
    expect(() => readDigestWorkerItems({
      selection: selection([first, second]),
      dispatchCount: 2,
      accountingDate: DATE,
      completedShards: [
        shard(0, [...workerPayloads(first), { name: "inputs.json", bytes: jsonBytes(pipelineInputs()) }]),
        shard(1, [...workerPayloads(second), {
          name: "inputs.json", bytes: new TextEncoder().encode(JSON.stringify(pipelineInputs(), null, 2)),
        }]),
      ],
    })).toThrow("disagree on shared pipeline inputs");
  });

  test("refuses health evidence identifying another article or worker", () => {
    const item = selectedArticle(1);
    for (const [change, message] of [
      [{ url_key: "f".repeat(64) }, "worker health identity does not match the selected article"],
      [{ source_id: "other-feed" }, "worker health row does not match its source, run, or shard"],
      [{ machine_shard: 1 }, "worker health row does not match its source, run, or shard"],
      [{ machine_job: "assemble" }, "worker health row does not match its source, run, or shard"],
    ] as const) {
      const members = workerPayloads(item).map(member => member.name.endsWith(".health.json")
        ? { ...member, bytes: jsonBytes({ ...JSON.parse(new TextDecoder().decode(member.bytes)), ...change }) }
        : member);
      expect(() => readDigestWorkerItems({
        selection: selection([item]),
        dispatchCount: 1,
        accountingDate: DATE,
        completedShards: [shard(0, members)],
      })).toThrow(message);
    }
  });

  test("validates every complete worker payload and the shared input contract", () => {
    const item = selectedArticle(1);
    const original = [
      ...workerPayloads(item, { chart: true, evaluation: 0.8 }),
      { name: "inputs.json", bytes: jsonBytes(pipelineInputs()) },
    ];
    const changes: Array<[string, Record<string, unknown>]> = [
      [".article.json", { text: null }],
      [".summary.json", { output_digest: "0".repeat(64) }],
      [".health.json", { stage: "fetch", outcome: "failed", code: "model_refused" }],
      [".eval.json", { hhem_delta: 0.5 }],
      [".visual.json", { visual_state: "render_failed", failure_detail: null, data_path: null }],
      ["inputs.json", { n_threads: 0 }],
    ];
    for (const [suffix, change] of changes) {
      const members = original.map(member => member.name.endsWith(suffix)
        ? { ...member, bytes: jsonBytes({ ...JSON.parse(new TextDecoder().decode(member.bytes)), ...change }) }
        : member);
      expect(() => readDigestWorkerItems({
        selection: selection([item]),
        dispatchCount: 1,
        accountingDate: DATE,
        completedShards: [shard(0, members)],
      })).toThrow("does not match its read contract");
    }
  });

  test("rejects malformed or misaddressed rendered charts before admission", () => {
    const item = selectedArticle(1);
    for (const change of [
      { spec: JSON.stringify({ item_id: item.item_id }) },
      { data_path: `digest/2026/12/18/${selectedArticle(2).item_id}.json` },
    ]) {
      const members = workerPayloads(item, { chart: true }).map(member => member.name.endsWith(".visual.json")
        ? { ...member, bytes: jsonBytes({ ...JSON.parse(new TextDecoder().decode(member.bytes)), ...change }) }
        : member);
      expect(() => readDigestWorkerItems({
        selection: selection([item]), dispatchCount: 1, accountingDate: DATE,
        completedShards: [shard(0, members)],
      })).toThrow("rendered worker chart does not match");
    }
  });

  test("preserves shared input bytes and rejects repeated inputs within a shard", () => {
    const item = selectedArticle(1);
    const bytes = new TextEncoder().encode(`${JSON.stringify(pipelineInputs(), null, 2)}\n`);
    const members = [...workerPayloads(item), { name: "inputs.json", bytes }];
    const input = {
      selection: selection([item]),
      dispatchCount: 1,
      accountingDate: DATE,
      completedShards: [shard(0, members)],
    };
    const result = readDigestWorkerItems(input);
    expect(result.inputsBytes).toEqual(bytes);
    expect(result.inputsBytes).not.toBe(bytes);
    expect(() => readDigestWorkerItems({
      ...input,
      completedShards: [shard(0, [...members, { name: "inputs.json", bytes }])],
    })).toThrow("repeats a member name");
  });

  test("binds sealed health and evaluation to the summary while allowing an absent visual", () => {
    const item = selectedArticle(1);
    const members = workerPayloads(item, { evaluation: 0.8 });
    const complete = shard(0, members);
    const input = {
      selection: selection([item]), dispatchCount: 1, accountingDate: DATE, completedShards: [complete],
    };
    expect(readDigestWorkerItems(input).items[0]?.visual).toBeNull();
    const change = (suffix: string, updates: Record<string, unknown>) => ({
      ...complete,
      members: complete.members.map(member => member.name.endsWith(suffix)
        ? { ...member, bytes: jsonBytes({ ...JSON.parse(new TextDecoder().decode(member.bytes)), ...updates }) }
        : member),
    });
    expect(() => readDigestWorkerItems({
      ...input, completedShards: [change(".eval.json", { output_digest: "0".repeat(64) })],
    })).toThrow("evaluation identity");
    expect(() => readDigestWorkerItems({
      ...input, completedShards: [change(".health.json", {
        stage: "summarize", outcome: "failed", code: "model_refused",
      })],
    })).toThrow("outcome does not match");
    expect(() => readDigestWorkerItems({
      ...input, completedShards: [change("inputs.json", { extractor_version: "other" })],
    })).toThrow("pipeline input versions");
    expect(() => readDigestWorkerItems({
      ...input, completedShards: [{ ...complete, members: complete.members.filter(member => member.name !== "inputs.json") }],
    })).toThrow("requires its article and pipeline inputs");
  });

  test("admits saved context crops and refuses inconsistent source evidence", () => {
    const item = { ...selectedArticle(1), article_text: "Retained\n\nsource words then more." };
    const text = "Retained source words";
    const members = workerPayloads(item, { evaluation: 0.8 });
    const article = {
      version: ARTICLE_VERSION, context_cropped: true, text, word_count: 3,
      source_word_count: 5, truncated: true, truncated_at_tokens: 5,
    };
    const evaluation = {
      truncation_flagged: true, source_words: 3, source_words_before_cap: 5,
      source_digest: createHash("sha256").update(text).digest("hex"),
    };
    const admit = (changes: Record<string, Record<string, unknown>> = {}) => {
      const updates: Record<string, Record<string, unknown>> = {
        ".article.json": article, ".summary.json": { source_truncated: true }, ".eval.json": evaluation,
      };
      const saved = members.map(member => {
        const suffix = member.name.slice(item.item_id.length);
        if (!updates[suffix]) return member;
        const payload = JSON.parse(new TextDecoder().decode(member.bytes));
        return { ...member, bytes: jsonBytes({ ...payload, ...updates[suffix], ...changes[suffix] }) };
      });
      return readDigestWorkerItems({
        selection: selection([item]), dispatchCount: 1, accountingDate: DATE, completedShards: [shard(0, saved)],
      }).items[0];
    };

    expect(admit()?.article).toMatchObject(article);
    expect(() => admit({ ".article.json": { text: "Retained words source" } })).toThrow("selected source prefix");
    expect(() => admit({ ".article.json": { source_word_count: 6 } })).toThrow("selected source prefix");
    expect(() => admit({ ".summary.json": { source_truncated: false } })).toThrow("summary truncation");
    for (const change of [
      { truncation_flagged: false }, { source_words: 2 }, { source_words_before_cap: 4 },
      { source_digest: createHash("sha256").update(item.article_text).digest("hex") },
    ]) {
      expect(() => admit({ ".eval.json": change })).toThrow("evaluation source evidence");
    }
  });
});
