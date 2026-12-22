/** Does a retention task hold its declaration to the kind it serves, and to one tree? */
import { afterAll, describe, expect, test } from "bun:test";
import { RetentionPolicySchema, TaskPolicySchema } from "@idhazh/common-contracts";
import { TaskInputError } from "../src/declare-task-errors";
import { ownedTreeOf, retentionPolicyOf } from "../src/read-retention-policy";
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
