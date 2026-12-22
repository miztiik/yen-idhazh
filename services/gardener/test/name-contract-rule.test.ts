/** Does the closed rule a refused declaration carries name the validator's code and the contract's own keys, and no word of the file? */
import { describe, expect, test } from "bun:test";
import { GardenerConfigSchema, JANUARY_DAYS, TaskPolicySchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { DeclarationRuleSchema } from "../src/declare-gardener-refusals";
import { nameContractRule } from "../src/name-contract-rule";
import { buildConfigFile, buildDeclaration } from "./build-gardener-config";
import type { Declaration } from "./build-gardener-config";

// Text no rule may repeat: a key the file made up, which a record or an object of the contract must never show.
const MARKER = "marker-text-from-the-file";

function without(value: Declaration, key: string): Declaration {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
}

function nameRule(schema: z.ZodType, value: unknown): string {
  const parsed = schema.safeParse(value);
  if (parsed.success) throw new Error("The value was expected to break its contract");
  return nameContractRule(schema, parsed.error);
}

const retention = buildDeclaration("retention");
const compaction = buildDeclaration("compaction");
const FOREVER = { unit: "forever" };
// The shortest monthly wait that packs years: the daily wait, the days of a January and one more.
const EARLIEST_MONTHLY_KEEP_DAYS = Number(compaction.daily_keep_days) + JANUARY_DAYS + 1;

describe("a declaration's rule is its issue code at the keys the contract declares", () => {
  test.each<[string, Declaration, string]>([
    ["a key no contract declares", { ...retention, [MARKER]: 1 }, "unrecognized_keys@"],
    ["a kind that is not there", without(retention, "kind"), "invalid_union@kind"],
    ["a kind nobody declared", { ...retention, kind: MARKER }, "invalid_union@kind"],
    ["a status that is not there", without(retention, "lifecycle_status"), "invalid_value@lifecycle_status"],
    ["a value of the wrong type", { ...retention, dry_run: "no" }, "invalid_type@dry_run"],
    ["a value out of range, two keys down", { ...retention, window: { unit: "days", value: 0 } }, "too_small@window.value"],
    ["a window unit nobody declared", { ...retention, window: { unit: MARKER, value: 1 } }, "invalid_union@window.unit"],
    ["a key an object of the contract does not declare", { ...retention, window: { unit: "days", value: 7, [MARKER]: 1 } }, "unrecognized_keys@window"],
    ["a list item of the wrong shape, its position dropped", { ...retention, owns: ["/not-relative"] }, "invalid_format@owns"],
    ["a read inside an owned folder, its position dropped", { ...retention, reads: ["state/seen", "state/traces/2026"] }, "custom@reads"],
  ])("%s", (_label, declaration, expected) => {
    expect(nameRule(TaskPolicySchema, declaration)).toBe(expected);
  });

  test.each<[string, Declaration, string]>([
    ["a monthly wait too short to pack years", { ...compaction, monthly_keep_days: EARLIEST_MONTHLY_KEEP_DAYS }, "custom@monthly_window"],
    [
      "a monthly wait that packs years too early",
      { ...compaction, monthly_window: FOREVER, monthly_keep_days: EARLIEST_MONTHLY_KEEP_DAYS - 1 },
      "custom@monthly_keep_days",
    ],
    ["a yearly wait with no year packing", { ...compaction, yearly_keep_months: 36 }, "custom@yearly_keep_months"],
    ["a yearly switch with no wait to switch on", { ...compaction, yearly_prune_enable: true }, "custom@yearly_prune_enable"],
    ["a state root named twice", { ...compaction, state_roots: ["state/a", "state/a"] }, "custom@state_roots"],
  ])("a compaction rule the contract wrote: %s", (_label, declaration, expected) => {
    expect(nameRule(TaskPolicySchema, declaration)).toBe(expected);
  });
});

describe("a made-up key is shown as `*`, whatever it is spelt like", () => {
  test.each<[string, string, Declaration, string]>([
    ["a key that is not a slug", "Full Grain", { unit: "days", value: 1 }, "invalid_key@series.*"],
    ["a key that is a slug", "traces", { unit: "days", value: 0 }, "too_small@series.*.value"],
    ["a key the contract declares elsewhere", "kind", { unit: "days", value: 0 }, "too_small@series.*.value"],
    ["a key the file made up", MARKER, { unit: "days", value: 0 }, "too_small@series.*.value"],
  ])("a series keyed by %s", (_label, key, window, expected) => {
    expect(nameRule(TaskPolicySchema, { ...retention, series: { [key]: window } })).toBe(expected);
  });

  test("a path the contract cannot place is shown as `*` too, and no key of the file is ever spelt", () => {
    const schema = z.object({ declared: z.intersection(z.object({ left: z.string() }), z.object({ right: z.string() })) });

    expect(nameRule(schema, { declared: { left: 1, right: "" } })).toBe("invalid_type@declared.*");
  });
});

describe("a config's rule is named the same way", () => {
  test.each<[string, unknown, string]>([
    ["a task named twice", buildConfigFile(2, ["traces", "traces"]), "custom@task_names"],
    ["a name that is not a slug, its position dropped", buildConfigFile(2, ["Traces"]), "invalid_format@task_names"],
    ["attempts that do not exceed the shards", { ...buildConfigFile(5, []), attempts: 5 }, "custom@attempts"],
    ["a year written as a number", { ...buildConfigFile(2, []), first_ledger_year: 2026 }, "invalid_type@first_ledger_year"],
    ["a version that is not there", without(buildConfigFile(2, []), "version"), "invalid_type@version"],
    ["a key no contract declares", { ...buildConfigFile(2, []), [MARKER]: 1 }, "unrecognized_keys@"],
    ["a file that is not an object", [], "invalid_type@"],
  ])("%s", (_label, config, expected) => {
    expect(nameRule(GardenerConfigSchema, config)).toBe(expected);
  });
});

describe("every rule it names is inside the closed grammar", () => {
  test("a rule from each contract is accepted by the grammar a refusal carries", () => {
    const rules = [
      nameRule(TaskPolicySchema, { ...retention, [MARKER]: 1 }),
      nameRule(TaskPolicySchema, { ...retention, series: { [MARKER]: { unit: "days", value: 0 } } }),
      nameRule(GardenerConfigSchema, buildConfigFile(2, ["traces", "traces"])),
      nameRule(GardenerConfigSchema, null),
    ];

    for (const rule of rules) expect(DeclarationRuleSchema.safeParse(rule).success).toBe(true);
  });

  test("a validation that failed with no issue is a defect, said without a word of the value", () => {
    expect(() => nameContractRule(z.string(), new z.ZodError([]))).toThrow(new TypeError("A failed validation holds at least one issue"));
  });
});
