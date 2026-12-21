/** Is each ledger's raw and compact file named by the one grammar, and does a trial root move it without crossing out of its tier? */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import {
  compactFolderOf, compactIndexPathOf, compactPathOf, compactRootOf, doorLedgerAt, foldersOf, rawRootOf, stagedPathOf,
} from "../src/name-ledger-folders";

const REGISTRY = fileURLToPath(new URL("../../../config/ledgers.json", import.meta.url));
const catalog = parseLedgerCatalog(JSON.parse(readFileSync(REGISTRY, "utf8")));
const folders = (name: string, trial: string[] = []) => foldersOf(catalog.require(name), trial);

describe("a door ledger's folders", () => {
  test("sit under the two roots, inside the registry prefix", () => {
    const nested = folders("holdout-pairs");

    expect(rawRootOf(nested)).toBe("state/raw/content-similarity-judge/holdout-pairs");
    expect(compactFolderOf(nested)).toBe("state/compact/content-similarity-judge/holdout-pairs");
    expect(compactRootOf(nested, "daily")).toBe("state/compact/content-similarity-judge/holdout-pairs/daily");
    expect(compactIndexPathOf(nested, "yearly")).toBe("state/compact/content-similarity-judge/holdout-pairs/index/yearly.json");
  });

  test.each<[Parameters<typeof compactPathOf>[1], string, string]>([
    ["daily", "2026-09-01", "state/compact/item-health/daily/2026/09/01.parquet"],
    ["monthly", "2026-09", "state/compact/item-health/monthly/2026/09.parquet"],
    ["yearly", "2026", "state/compact/item-health/yearly/2026/2026.parquet"],
  ])("a %s file for %s is %s, and its JSON twin differs only in the suffix", (period, covers, path) => {
    expect(compactPathOf(folders("item-health"), period, covers)).toBe(path);
    expect(compactPathOf(folders("item-health"), period, covers, "json")).toBe(path.replace(/\.parquet$/, ".json"));
  });

  test.each<[Parameters<typeof compactPathOf>[1], string]>([
    ["daily", "2026-09"], ["monthly", "2026-09-01"], ["yearly", "2026-09"], ["daily", "2026-09-01/../x"],
    ["daily", "\u0662\u0660\u0662\u0666-\u0660\u0669-\u0660\u0661"], ["monthly", "../2026"],
  ])("a %s file cannot cover %j, so it is refused rather than filed", (period, covers) => {
    expect(() => compactPathOf(folders("item-health"), period, covers)).toThrow("is not a");
  });
});

describe("where a ledger sits for a parity check", () => {
  test("a door ledger is its raw root and another grain is its own folder", () => {
    expect(stagedPathOf(folders("gardener"))).toBe("state/raw/gardener");
    expect(stagedPathOf(folders("traces"))).toBe("state/traces");
    expect(stagedPathOf(folders("digest-fragments"))).toBe("state/digest-fragments");
  });

  test("a folder is a door ledger's only when its grain is raw-and-compact", () => {
    expect(doorLedgerAt(catalog, ["item-health"])?.name).toBe("item-health");
    expect(doorLedgerAt(catalog, ["content-similarity-judge", "holdout-pairs"])?.name).toBe("holdout-pairs");
    expect(doorLedgerAt(catalog, ["traces"])).toBeUndefined();
    expect(doorLedgerAt(catalog, ["content-similarity-judge"])).toBeUndefined();
  });
});

describe("a trial root", () => {
  test("goes after the tier for a door ledger, under raw for traces, and right behind the folder for any other grain", () => {
    expect(rawRootOf(folders("item-health", ["pipeline-tests", "case-a"]))).toBe("state/raw/pipeline-tests/case-a/item-health");
    expect(compactFolderOf(folders("item-health", ["pipeline-tests"]))).toBe("state/compact/pipeline-tests/item-health");
    expect(stagedPathOf(folders("traces", ["pipeline-tests", "case-a"]))).toBe("state/raw/traces/pipeline-tests/case-a");
    expect(stagedPathOf(folders("digest-fragments", ["pipeline-tests"]))).toBe("state/digest-fragments/pipeline-tests");
  });

  test.each([[""], ["."], [".."], ["a/b"]])("a segment %j is refused, so a trial root cannot climb out of its tier", segment => {
    expect(() => folders("item-health", [segment])).toThrow("cannot be a folder of a trial root");
  });
});
