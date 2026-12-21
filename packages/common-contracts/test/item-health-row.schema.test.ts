/** Do native item-health reads retain the worker census rules and old names? */
import { expect, test } from "bun:test";
import {
  ITEM_HEALTH_ROW_VERSION, ItemHealthRowSchema,
} from "../src/schemas/item-health-row.schema";

async function fixture(name: string): Promise<Record<string, unknown>> {
  return Bun.file(new URL(`../../../tests/fixtures/contracts/item-health-row/${name}`, import.meta.url)).json();
}

test("named retained item-health rows parse with their recorded versions", async () => {
  for (const name of [
    "published.json", "published-with-elements.json",
    "extract-too-short.json", "summarize-model-unreachable.json",
  ]) {
    const raw = await fixture(name);
    const parsed = ItemHealthRowSchema.parse(raw);
    expect(parsed.version).toBe(raw.version as string);
    expect(parsed.stage).toBe(raw.stage as "plan" | "fetch" | "extract" | "summarize" | "publish");
    expect(parsed.outcome).toBe(raw.outcome as "ok" | "failed");
    expect(ItemHealthRowSchema.parse(parsed)).toEqual(parsed);
  }
});

test("item-health reads the retired machine headings and drops retired cells", async () => {
  const raw = await fixture("published.json");
  const { machine_job: _machineJob, machine_shard: _machineShard, ...withoutCurrentNames } = raw;
  const parsed = ItemHealthRowSchema.parse({
    ...withoutCurrentNames,
    job: "work",
    shard: 0,
    runner_name: "retired per-item copy",
  });
  expect(parsed.machine_job).toBe("work");
  expect(parsed.machine_shard).toBe(0);
  expect(parsed).not.toHaveProperty("job");
  expect(parsed).not.toHaveProperty("runner_name");

  const currentWins = ItemHealthRowSchema.parse({
    ...raw,
    machine_job: "work",
    machine_shard: 1,
    shard: 0,
  });
  expect(currentWins.machine_shard).toBe(1);
});

test("item-health enforces terminal state, code stage and extraction evidence", async () => {
  const failed = await fixture("extract-too-short.json");
  expect(ItemHealthRowSchema.safeParse({ ...failed, stage: "fetch" }).success).toBe(false);
  expect(ItemHealthRowSchema.safeParse({
    ...failed,
    outcome: "failed",
    code: null,
  }).success).toBe(false);

  const published = await fixture("published.json");
  expect(ItemHealthRowSchema.safeParse({
    ...published,
    elements_found: 1,
    element_class: "chartable",
  }).success).toBe(false);
  expect(ItemHealthRowSchema.safeParse({
    ...published,
    machine_job: "work",
    machine_shard: null,
  }).success).toBe(false);
});

test("item-health declares the current native schema version", () => {
  const metadata = ItemHealthRowSchema.meta() as {
    version: string; changelog: { version: string; change: string; why: string }[];
  };
  expect(metadata.version).toBe(ITEM_HEALTH_ROW_VERSION);
  expect(metadata.changelog[0]!.version).toBe(metadata.version);
  expect(metadata.changelog.every(entry => entry.change && entry.why)).toBe(true);
});
