/** Verify search totals require distinct matched response contexts. */
import { expect, test } from "bun:test";
import { createChildContext, createRootContext } from "@idhazh/common-contracts";
import { measureDigestOperations } from "../src/measure-digest-operations";
import { observeDigestSearch } from "../src/observe-digest-search";

test("sums repeated matched search calls and refuses incomplete evidence", async () => {
  const parent = createRootContext();
  for (const kind of ["matched", "missing", "foreign", "echo", "duplicate"] as const) {
    const observations = measureDigestOperations(parent);
    const duplicate = createChildContext(parent);
    for (let index = 0; index < 2; index += 1) {
      const operation = createChildContext(parent);
      const result = await observeDigestSearch({
        operation, observations, signal: new AbortController().signal,
        execute: async received => {
          if (kind === "duplicate") received(duplicate, index + 1);
          else if (index === 0 || kind === "matched") received(createChildContext(operation), index + 1);
          else if (kind === "foreign") received(createRootContext(), index + 1);
          else if (kind === "echo") received(operation, index + 1);
          return [[index]];
        },
      });
      expect(result).toEqual([[index]]);
    }
    const result = observations.closeAvailable();
    if (kind === "matched") {
      expect(result.unavailable).toEqual([]);
      expect(result.totals).toHaveLength(1);
      expect(result.totals[0]).toMatchObject({
        task_name: "encode-search-texts",
        measurement: { outcome: "success", started_at: null, finished_at: null, elapsed_ms: 3 },
      });
    } else {
      expect(result).toEqual({ totals: [], unavailable: ["encode-search-texts"] });
    }
  }
});
