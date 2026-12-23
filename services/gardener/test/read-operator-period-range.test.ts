/** Is a backlog range held to the grain its one task keeps, and refused in words that say what to type? */
import { describe, expect, test } from "bun:test";
import { TaskPolicySchema } from "@idhazh/common-contracts";
import { readOperatorPeriodRange } from "../src/read-operator-period-range";
import { buildDeclaration } from "./build-gardener-config";

const task = (...given: Parameters<typeof buildDeclaration>) => TaskPolicySchema.parse(buildDeclaration(...given));
const DAY_RETENTION = task("retention");
const MONTH_RETENTION = task("retention", "active", { window: { unit: "months", value: 3 } });
const COMPACTION = task("compaction");
const COLLECTION = task("collection");

describe("a range an operator names", () => {
  test("is none when the line names no range", () => {
    expect(readOperatorPeriodRange(undefined, undefined, DAY_RETENTION)).toBeNull();
  });

  test("is days for a task that keeps days, and months for a compaction or a task that keeps months", () => {
    expect(readOperatorPeriodRange("2026-09-01", "2026-09-01", DAY_RETENTION)).toEqual(["2026-09-01", "2026-09-01"]);
    expect(readOperatorPeriodRange("2026-08", "2026-09", COMPACTION)).toEqual(["2026-08", "2026-09"]);
    expect(readOperatorPeriodRange("2026-08", "2026-09", MONTH_RETENTION)).toEqual(["2026-08", "2026-09"]);
  });

  test.each([
    ["2026-09-01", undefined, DAY_RETENTION, "--from and --to must be supplied together"],
    ["2026-09-01", "2026-09-02", undefined, "--from and --to are available only with one named task"],
    ["2026-09", "2026-09", DAY_RETENTION, "--from and --to must be YYYY-MM-DD dates for this task"],
    ["2026-09-01", "2026-09-02", COMPACTION, "--from and --to must be real YYYY-MM months for this task"],
    ["2026-02-30", "2026-03-01", DAY_RETENTION, "--from and --to must be YYYY-MM-DD dates for this task"],
    ["2026-09-02", "2026-09-01", DAY_RETENTION, "--from must not be later than --to"],
    ["2026-09-01", "2026-09-02", COLLECTION, "this task has no date- or month-based backlog range"],
  ])("from %s to %s is refused", (start, end, named, reason) => {
    expect(() => readOperatorPeriodRange(start, end, named)).toThrow(reason);
  });
});
