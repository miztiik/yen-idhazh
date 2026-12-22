/** Does a state byte count join the publication inventory without disturbing any other entry? */
import { expect, test } from "bun:test";
import { serializeRecordsJson } from "@idhazh/common-contracts/records-json";
import { PublicationInventoryDefaults } from "@idhazh/common-contracts/schemas/publication-inventory";
import { upsertPublicationStateEntries } from "../src/upsert-publication-state-entries";

const inventory = serializeRecordsJson({
  ...PublicationInventoryDefaults,
  entries: [
    { root: "public", path: "assist/index/base.json", bytes: 11, items: 0 },
    { root: "state", path: "raw/known.parquet", bytes: 1, items: 0 },
    { root: "state", path: "raw/unrelated.parquet", bytes: 15, items: 0 },
  ],
  total_bytes: 11,
  total_items: 0,
}, new Set(["changelog", "entries"]));

test("new state files are added, a known one is updated, and every other entry and total is kept", () => {
  const updated = JSON.parse(
    upsertPublicationStateEntries(inventory, { "raw/known.parquet": 7, "raw/new.parquet": 9 }).toString("utf8"),
  );
  expect(updated.entries).toEqual([
    { root: "public", path: "assist/index/base.json", bytes: 11, items: 0 },
    { root: "state", path: "raw/known.parquet", bytes: 7, items: 0 },
    { root: "state", path: "raw/new.parquet", bytes: 9, items: 0 },
    { root: "state", path: "raw/unrelated.parquet", bytes: 15, items: 0 },
  ]);
  expect(updated.total_bytes).toBe(11);
  expect(updated.total_items).toBe(0);
});

test("a negative or fractional byte count is refused", () => {
  expect(() => upsertPublicationStateEntries(inventory, { "raw/new.parquet": -1 })).toThrow();
  expect(() => upsertPublicationStateEntries(inventory, { "raw/new.parquet": 1.5 })).toThrow();
});
