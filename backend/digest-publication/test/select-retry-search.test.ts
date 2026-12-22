/** Does a retry reuse only measured vectors for the still-admitted texts? */
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRootContext } from "@idhazh/common-contracts";
import { SEARCH_DIMENSIONS } from "../src/pack-digest-vectors";
import { runRetryDigestSearch } from "../src/run-retry-digest-search";
import { selectRetrySearch } from "../src/select-retry-search";

test("keeps surviving vectors and identifies newly admitted text", () => {
  const vector = Buffer.alloc(SEARCH_DIMENSIONS, 1).toString("base64");
  const previous = {
    selected: [{ item_id: "one", text: "One" }, { item_id: "two", text: "Two" }],
    embeddings: {
      model_id: "encoder", dimensions: SEARCH_DIMENSIONS, dtype: "int8" as const,
      vectors: { one: vector, two: vector },
    },
  };
  const retry = selectRetrySearch({
    previous, selected: [{ item_id: "two", text: "Two" }, { item_id: "three", text: "Three" }],
    modelId: "encoder",
  });
  expect(retry.embeddings?.vectors).toEqual({ two: vector });
  expect(retry.missing).toEqual(["three"]);
  expect(() => selectRetrySearch({
    previous, selected: [{ item_id: "two", text: "Different" }], modelId: "encoder",
  })).toThrow("Retry search text differs");
  expect(() => selectRetrySearch({
    previous: { ...previous, embeddings: { ...previous.embeddings, vectors: { two: "invalid" } } },
    selected: [{ item_id: "two", text: "Two" }], modelId: "encoder",
  })).toThrow("Completed search vectors");
});

test("does not invent vectors when the first encoding was unavailable", () => {
  expect(selectRetrySearch({
    previous: { selected: [{ item_id: "one", text: "One" }], embeddings: null },
    selected: [{ item_id: "one", text: "One" }], modelId: "encoder",
  })).toEqual({ embeddings: null, missing: [] });
});

test("reuses a survivor when an earlier candidate excluded a duplicate", async () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const config = JSON.parse(await readFile(new URL("../../../config/idhazh.json", import.meta.url), "utf8"));
  const modelId: string = config.classification_encoding.model_id;
  const vector = Buffer.alloc(SEARCH_DIMENSIONS, 1).toString("base64");
  const context = createRootContext();
  const input = {
    root, date: "2026-12-19", operation: context, signal: new AbortController().signal,
    run: { run_id: "2026-12-19-17", attempt: 1, started_at: "2026-12-19T00:00:00Z", context },
    modelId, retained: null, items: [{ item_id: "survivor", title: "Fresh", summary: "Story" }],
    previous: {
      selected: [{ item_id: "survivor", text: "Fresh. Story" }],
      embeddings: { model_id: modelId, dimensions: SEARCH_DIMENSIONS, dtype: "int8" as const, vectors: { survivor: vector } },
      unavailableIds: [],
    },
  };
  const result = await runRetryDigestSearch(input);
  expect(result.search.status).toBe("retained");
  expect(result.search.embeddings?.vectors).toEqual({ survivor: vector });
  const unavailable = await runRetryDigestSearch({
    ...input, previous: { ...input.previous, embeddings: null, unavailableIds: ["survivor"] },
  });
  expect(unavailable.search.status).toBe("unavailable");
  expect(unavailable.search.embeddings).toBeNull();
});
