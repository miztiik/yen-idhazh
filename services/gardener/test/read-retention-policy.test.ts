/** Does a retention task hold its declaration to the kind it serves, to one tree, and to a lookback that has a default? */
import { afterAll, describe, expect, test } from "bun:test";
import { RetentionPolicySchema, TaskPolicySchema } from "@idhazh/common-contracts";
import { DEFAULT_DAY_LOOKBACK_PERIODS, DEFAULT_MONTH_LOOKBACK_PERIODS } from "../src/choose-period-inputs";
import { TaskInputError } from "../src/declare-task-errors";
import { lookbackPeriodsOf, ownedTreeOf, retentionPolicyOf } from "../src/read-retention-policy";
import { buildDeclaration } from "./build-gardener-config";
import { buildRetentionPolicy, buildTaskContext } from "./build-task-context";
import { makeFolder, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

// A retention declaration read through its own member of the contract, so a test holds it as the policy a task reads.
const retention = (changes: Record<string, unknown>) => RetentionPolicySchema.parse(buildDeclaration("retention", "active", changes));

describe("the declaration a task is handed", () => {
  test("is its policy when it is a retention declaration", async () => {
    const context = await buildTaskContext(await makeFolder(), [], [], { policy: buildRetentionPolicy({ owns: ["state/traces"] }) });

    expect(retentionPolicyOf(context, "traces").owns).toEqual(["state/traces"]);
  });

  test("is refused, naming the task and the kind, when it is another kind: a task is bound to its kind and this holds it there", async () => {
    const context = await buildTaskContext(await makeFolder(), [], [], { policy: TaskPolicySchema.parse(buildDeclaration("compaction")) });

    expect(() => retentionPolicyOf(context, "traces")).toThrow(new TaskInputError("traces is a retention task and was handed a compaction declaration"));
  });
});

describe("the one tree a task walks", () => {
  test("is the one folder its declaration owns", () => {
    expect(ownedTreeOf(retention({ owns: ["state/digest-fragments"] }), "digest-fragments")).toBe("state/digest-fragments");
  });

  test.each<[string, string[]]>([["none", []], ["two", ["state/a", "state/b"]]])("is refused when the declaration owns %s", (_label, owns) => {
    expect(() => ownedTreeOf(retention({ owns }), "traces")).toThrow(new TaskInputError("traces walks one tree, so its declaration owns exactly one folder"));
  });
});

describe("how far back a scheduled pass looks", () => {
  test("is the declaration's own lookback when it names one", () => {
    expect(lookbackPeriodsOf(retention({ window: { unit: "days", value: 7 }, lookback: 3 }))).toBe(3);
    expect(lookbackPeriodsOf(retention({ window: { unit: "months", value: 13 }, lookback: 5 }))).toBe(5);
  });

  test.each<[string, Record<string, unknown>, number]>([
    ["a window of days", { unit: "days", value: 7 }, DEFAULT_DAY_LOOKBACK_PERIODS],
    ["a window that keeps every day", { unit: "forever" }, DEFAULT_DAY_LOOKBACK_PERIODS],
    ["a window of months", { unit: "months", value: 13 }, DEFAULT_MONTH_LOOKBACK_PERIODS],
  ])("is the default for %s when it names none", (_label, window, expected) => {
    expect(lookbackPeriodsOf(retention({ window }))).toBe(expected);
  });
});
