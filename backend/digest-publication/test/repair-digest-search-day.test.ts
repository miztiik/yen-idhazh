import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { createRootContext } from "@idhazh/common-contracts";
import { DigestDaySchema } from "@idhazh/common-contracts/schemas/digest-day";
import { startSearchTestServer } from "../../../services/text-encoder/test/start-search-test-server";
import { SEARCH_DIMENSIONS } from "../src/pack-digest-vectors";
import { readBackfillDates, repairDigestSearchDay } from "../src/repair-digest-search-day";

const date = "2026-08-19";
const today = "2026-08-20";

test("backfill requires named calendar dates and rejects future days before reading any editions", () => {
  expect(readBackfillDates([today, date, date], today)).toEqual([date, today]);
  expect(() => readBackfillDates([], today)).toThrow("Name at least one UTC day");
  expect(() => readBackfillDates(["2026-02-30"], today)).toThrow("Invalid UTC day");
  expect(() => readBackfillDates(["2026-08-21"], today)).toThrow("after today");
});

test("replaces the whole wrong block, excludes unreadable items, and leaves complete and open days alone", async () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const { binding, server, clientRoot, requestContexts, close } = await startSearchTestServer(root);
  try {
    const at = `${date}T12:00:00Z`;
    const item = {
      vertical: "briefs", source_url: "https://example.test/example", source_id: "example",
      source_name: "Example", introduced_by_run: 1, band: "medium",
    };
    const stale = Buffer.alloc(SEARCH_DIMENSIONS, 5).toString("base64");
    const day = DigestDaySchema.parse({
      date, generated_at: at, partial: false, items_planned: 3, items_failed: 0,
      runs: [{ n: 1, at, items_added: 3 }],
      verticals: [{ id: "briefs", display_name: "Briefs", count: 3 }],
      items: [
        { ...item, item_id: "briefs-01", title: "Solar record", summary: "More panels joined the power grid." },
        { ...item, item_id: "briefs-02", title: "Bridge opens", summary: "A safer route across the river.",
          source_url: "https://example.test/bridge" },
        { ...item, item_id: "briefs-03", title: "\u65e5\u672c", summary: "\u65b0\u805e",
          source_url: "https://example.test/news" },
      ],
      embeddings: { model_id: binding.encoder.model_id, dimensions: SEARCH_DIMENSIONS, dtype: "int8",
        vectors: { "briefs-01": stale, "briefs-03": stale } },
    });
    const input = { root: clientRoot, operation: createRootContext(), signal: new AbortController().signal, binding };
    expect(await repairDigestSearchDay({ ...input, day, today: date })).toBeNull();
    expect(requestContexts).toHaveLength(0);
    const repair = await repairDigestSearchDay({ ...input, day, today });
    if (repair?.embeddings == null) throw new Error("Expected repaired vectors");
    expect(repair.items).toEqual(day.items);
    expect(Object.keys(repair.embeddings.vectors)).toEqual(["briefs-01", "briefs-02"]);
    expect(repair.embeddings.vectors["briefs-01"]).not.toBe(stale);
    const requests = requestContexts.length;
    expect(await repairDigestSearchDay({ ...input, day: repair, today })).toBeNull();
    const unreadable = DigestDaySchema.parse({
      ...day, items: [day.items[2]], items_planned: 1,
      runs: [{ n: 1, at, items_added: 1 }],
      verticals: [{ id: "briefs", display_name: "Briefs", count: 1 }],
      embeddings: { ...day.embeddings, vectors: { "briefs-03": stale } },
    });
    expect((await repairDigestSearchDay({ ...input, day: unreadable, today }))?.embeddings?.vectors).toEqual({});
    const empty = DigestDaySchema.parse({
      ...day, items: [], items_planned: 0, runs: [{ n: 1, at, items_added: 0 }], verticals: [],
      embeddings: { ...day.embeddings, model_id: "retired-search", vectors: {} },
    });
    await expect(repairDigestSearchDay({ ...input, day: empty, today })).rejects.toThrow("without items");
    expect(requestContexts).toHaveLength(requests);
    await server.stop(true);
    await expect(repairDigestSearchDay({ ...input, day, today })).rejects.toThrow("did not return every earned vector");
  } finally {
    await server.stop(true);
    await close();
  }
}, 120_000);
