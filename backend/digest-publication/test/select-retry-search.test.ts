/** Does a retry reuse only measured vectors for the still-admitted texts? */
import { expect, test } from "bun:test";
import { SEARCH_DIMENSIONS } from "../src/pack-digest-vectors";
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
});

test("does not invent vectors when the first encoding was unavailable", () => {
  expect(selectRetrySearch({
    previous: { selected: [{ item_id: "one", text: "One" }], embeddings: null },
    selected: [{ item_id: "one", text: "One" }], modelId: "encoder",
  })).toEqual({ embeddings: null, missing: [] });
});
