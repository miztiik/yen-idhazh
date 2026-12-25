/** Does a pass end on a defect before a cause outside the code before a budget, and on the first of the stops of the same kind? */
import { describe, expect, test } from "bun:test";
import type { GardenerFault } from "@idhazh/common-contracts";
import { stopAtCeiling, stopForFault } from "../src/declare-compaction-stop";
import type { Stop } from "../src/declare-compaction-stop";
import { pickPassStop } from "../src/pick-pass-stop";

const ceiling = (period: string) => stopAtCeiling(period);
const deferred = (period: string) => stopForFault(period, "range-starts-late");
const failed = (period: string) => stopForFault(period, "manual-action");

describe("which stop ends the pass", () => {
  test("none when no step stopped, so the pass ran out", () => {
    expect(pickPassStop([])).toBeNull();
  });

  test.each<[string, Stop[], Stop]>([
    ["a budget alone", [ceiling("2026-09-20")], ceiling("2026-09-20")],
    ["a cause outside the code before a budget, whichever came first", [ceiling("2026-09-20"), deferred("2026")], deferred("2026")],
    ["a defect before a cause outside the code", [deferred("2026"), failed("2026-09")], failed("2026-09")],
    ["a defect before a budget and a cause outside the code", [ceiling("2026-09-20"), deferred("2026"), failed("2026-09")], failed("2026-09")],
    ["the first defect of two", [failed("2026"), failed("2026-09")], failed("2026")],
    ["the first cause outside the code of two", [deferred("2026-10-01"), deferred("2026-10-02")], deferred("2026-10-01")],
    ["the first budget of two", [ceiling("2026-08"), ceiling("2026-09-20")], ceiling("2026-08")],
  ])("%s", (_label, stops, expected) => {
    expect(pickPassStop(stops)).toEqual(expected);
  });

  test("a stop that names a defect by a raised fault fails the pass like a refusal a person must settle", () => {
    expect(pickPassStop([ceiling("a"), stopForFault("b", "raised")])).toEqual({ because: "failed", resume_from: "b", fault: "raised" });
  });

  test("the stop a fault names is the one its word says: a defect and a refusal fail, and every other word defers", () => {
    const failing: GardenerFault[] = ["raised", "manual-action"];
    const waiting: GardenerFault[] = ["api-unavailable", "range-starts-late", "no-month-to-reopen", "packed-file-unreadable"];

    expect(failing.map(fault => stopForFault("p", fault).because)).toEqual(["failed", "failed"]);
    expect(waiting.map(fault => stopForFault("p", fault).because)).toEqual(["deferred", "deferred", "deferred", "deferred"]);
  });

  test("a stop that says the pass ran out is no stop at all", () => {
    expect(pickPassStop([{ because: "exhausted", resume_from: "p", fault: null }])).toBeNull();
  });
});
