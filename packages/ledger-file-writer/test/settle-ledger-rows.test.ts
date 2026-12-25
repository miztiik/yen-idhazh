/** Does the standard settlement keep the rows Python's `settle_rows` keeps, and name what it dropped? */
import { describe, expect, test } from "bun:test";
import {
  firstWinsByKey, keepLatestAttemptPerUnit, LEDGER_DECLARATIONS, preferByKey, SettleRefused,
} from "../src";
import type { DoorLedgerDeclaration, DoorLedgerName, LedgerDeclaration, Preference } from "../src";
import { holdSameCells } from "../src/settle/hold-same-cells";
import { spellKeyCells } from "../src/settle/spell-key-cells";
import { DAY, held, marksOf } from "./held-ledger-row";

const door = (ledger: DoorLedgerName): DoorLedgerDeclaration<object> => LEDGER_DECLARATIONS[ledger];
const allDeclarations: readonly LedgerDeclaration<object>[] = Object.values(LEDGER_DECLARATIONS);
const prune = (mark: string, cells: object = {}) => ({ date: DAY, run_id: `${DAY}-1`, mark, ...cells });

describe("keepLatestAttemptPerUnit", () => {
  test("keeps the highest attempt of each unit, whole, in the order given", () => {
    const firstTry = [held("visual-prunes", prune("first"), { unit: 1 }), held("visual-prunes", prune("third"), { unit: 1 })];
    const other = held("visual-prunes", prune("other"), { unit: 2 });
    const secondTry = held("visual-prunes", prune("second"), { unit: 1, attempt: 2 });

    // A re-run replaces its first try even when it filed fewer rows.
    expect(marksOf(keepLatestAttemptPerUnit([firstTry, [other], [secondTry]]))).toEqual(["other", "second"]);
  });

  test("one attempt that wrote a unit twice is its later file", () => {
    const earlier = [held("visual-prunes", prune("a"), { unit: 1 }), held("visual-prunes", prune("b"), { unit: 1 })];
    const later = [held("visual-prunes", prune("c"), { unit: 1 })];

    expect(marksOf(keepLatestAttemptPerUnit([earlier, later]))).toEqual(["c"]);
  });

  test("a higher attempt wins from an earlier file, because the attempt decides before the file does", () => {
    const rerun = held("visual-prunes", prune("rerun"), { unit: 1, attempt: 2 });
    const first = held("visual-prunes", prune("first"), { unit: 1 });

    expect(marksOf(keepLatestAttemptPerUnit([[rerun], [first]]))).toEqual(["rerun"]);
  });

  test("a unit's rows in its winning file all stay, and an empty period has nothing", () => {
    const both = [held("visual-prunes", prune("x"), { unit: 1 }), held("visual-prunes", prune("y"), { unit: 1 })];

    expect(marksOf(keepLatestAttemptPerUnit([both]))).toEqual(["x", "y"]);
    expect(keepLatestAttemptPerUnit([])).toEqual([]);
  });
});

describe("firstWinsByKey and preferByKey", () => {
  const key = ["date", "run_id"];

  test("the first row of a key stands, and each cell only the dropped row filled is named", () => {
    const first = held("visual-prunes", prune("first", { fetch_ms: null, note: "" }), { unit: 1 });
    const repeat = held("visual-prunes", prune("repeat", {
      fetch_ms: 40, note: "x", count: 0, flag: false, items: [], gone: null, blank: "",
    }), { unit: 2 });

    const settled = firstWinsByKey([first, repeat], key);

    expect(marksOf(settled.rows)).toEqual(["first"]);
    // A zero, a false and an empty list are filled cells; null and the empty string are not.
    expect(settled.droppedCells.map(({ cell }) => cell)).toEqual(["fetch_ms", "note", "count", "flag", "items"]);
    expect(settled.droppedCells[0]!.key).toEqual([DAY, `${DAY}-1`]);
    expect(settled.unreadablePreferences).toEqual([]);
  });

  test("a cell the kept row also filled goes unnamed", () => {
    const first = held("visual-prunes", prune("first", { fetch_ms: 10 }), { unit: 1 });
    const repeat = held("visual-prunes", prune("repeat", { fetch_ms: 40 }), { unit: 2 });

    expect(firstWinsByKey([first, repeat], key).droppedCells).toEqual([]);
  });

  test("the winner of a preference takes the slot of the row it replaces", () => {
    const rows = [
      held("visual-prunes", { date: DAY, run_id: "r1", mark: "r1-first" }, { unit: 1 }),
      held("visual-prunes", { date: DAY, run_id: "r2", mark: "r2" }, { unit: 2 }),
      held("visual-prunes", { date: DAY, run_id: "r1", mark: "r1-later" }, { unit: 3 }),
    ];
    const laterReplaces: Preference<object> = () => ({ winner: "later" });
    const keptStays: Preference<object> = () => ({ winner: "kept" });

    expect(marksOf(preferByKey(rows, key, laterReplaces).rows)).toEqual(["r1-later", "r2"]);
    expect(marksOf(preferByKey(rows, key, keptStays).rows)).toEqual(["r1-first", "r2"]);
  });

  test("a preference that cannot read a row leaves the kept row and says so by value", () => {
    const first = held("visual-prunes", prune("first"), { unit: 1 });
    const repeat = held("visual-prunes", prune("repeat"), { unit: 2 });
    const cannotRead: Preference<object> = () => ({ winner: "kept", unreadable: "the instant is not a time" });

    const settled = preferByKey([first, repeat], key, cannotRead);

    expect(marksOf(settled.rows)).toEqual(["first"]);
    expect(settled.unreadablePreferences).toEqual([{ key: [DAY, `${DAY}-1`], reason: "the instant is not a time" }]);
  });

  test("a key cell that is absent or not a scalar refuses, naming the cell and never its value", () => {
    const missing = held("visual-prunes", { date: DAY, mark: "m" }, { unit: 1 });
    const nested = held("visual-prunes", { date: DAY, run_id: ["secret value"], mark: "n" }, { unit: 1 });

    for (const row of [missing, nested]) {
      const error = (() => { try { firstWinsByKey([row], key); } catch (caught) { return caught; } })();
      expect(error).toBeInstanceOf(SettleRefused);
      expect(error).toMatchObject({ reason: "unusable-key-cell", ledger: "visual-prunes", facts: ["run_id"] });
      expect((error as SettleRefused).message).not.toContain("secret value");
    }
  });

  test("a key spells as Python spelled it, so the cells None, True and 7 compare as the text they were", () => {
    expect(spellKeyCells("seen", { a: null, b: true, c: false, d: 7, e: "x" }, ["a", "b", "c", "d", "e"]))
      .toEqual(["None", "True", "False", "7", "x"]);
  });
});

describe("a declared standard settlement", () => {
  test("keeps the first row two work units filed for one key", () => {
    const earlier = held("visual-prunes", prune("earlier"), { unit: 1 });
    const later = held("visual-prunes", prune("later"), { unit: 2 });

    expect(marksOf(door("visual-prunes").settle([[earlier], [later]]).rows)).toEqual(["earlier"]);
  });

  test("ranks the work unit before the key, so a re-run replaces its try even where it filed another key", () => {
    const tryOne = [
      held("visual-prunes", { date: DAY, run_id: "r1", mark: "try-1-r1" }, { unit: 1 }),
      held("visual-prunes", { date: DAY, run_id: "r2", mark: "try-1-r2" }, { unit: 1 }),
    ];
    const tryTwo = [held("visual-prunes", { date: DAY, run_id: "r1", mark: "try-2-r1" }, { unit: 1, attempt: 2 })];

    expect(marksOf(door("visual-prunes").settle([tryOne, tryTwo]).rows)).toEqual(["try-2-r1"]);
  });

  test("settles an empty period to nothing, for every door ledger", () => {
    for (const declaration of allDeclarations) {
      if (declaration.storage !== "door") continue;
      expect(declaration.settle([])).toEqual({ rows: [], droppedCells: [], unreadablePreferences: [] });
    }
  });

  test("refuses a row filed under another ledger, for every door ledger", () => {
    for (const declaration of allDeclarations) {
      if (declaration.storage !== "door") continue;
      const stranger = held(declaration.ledger === "seen" ? "published" : "seen", prune("stranger"), { unit: 1 });

      expect(() => declaration.settle([[stranger]])).toThrow(SettleRefused);
      expect(() => declaration.settle([[stranger]])).toThrow(/^foreign-ledger-row: /);
    }
  });
});

describe("holdSameCells", () => {
  test("compares by value, in any key order, with zero equal to minus zero", () => {
    expect(holdSameCells({ a: 1, b: [1, { c: null }] }, { b: [1, { c: null }], a: 1 })).toBe(true);
    expect(holdSameCells({ a: 0 }, { a: -0 })).toBe(true);
  });

  test("tells apart a changed value, a missing cell, an extra cell and a reordered list", () => {
    expect(holdSameCells({ a: 1 }, { a: 2 })).toBe(false);
    expect(holdSameCells({ a: 1 }, { a: 1, b: null })).toBe(false);
    expect(holdSameCells({ a: 1, b: null }, { a: 1 })).toBe(false);
    expect(holdSameCells({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(holdSameCells({ a: "1" }, { a: 1 })).toBe(false);
  });
});
