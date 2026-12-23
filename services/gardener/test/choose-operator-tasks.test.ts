/** Does a named task run alone as shard 0, a named shard run what this wake gives it, and every other naming get refused? */
import { describe, expect, test } from "bun:test";
import { chooseOperatorTasks } from "../src/choose-operator-tasks";
import { buildDeclaration, buildGarden } from "./build-gardener-config";

const GARDEN = buildGarden(2, {
  traces: buildDeclaration("retention"),
  trials: buildDeclaration("retention", "paused", { owns: ["state/trials"] }),
  "old-runs": buildDeclaration("collection", "retired"),
});

describe("one task by name", () => {
  test("runs alone, as shard 0", () => {
    expect(chooseOperatorTasks({ name: "traces" }, GARDEN)).toEqual({ names: ["traces"], shard: 0 });
  });

  test.each([
    ["trials", "trials is paused, and only an active task runs. Set it active in its declaration first"],
    ["old-runs", "old-runs is retired, and only an active task runs. Set it active in its declaration first"],
    ["unknown", "no task is called unknown: there is no config/gardener/unknown.json"],
  ])("is refused when %s cannot run", (name, reason) => {
    expect(() => chooseOperatorTasks({ name }, GARDEN)).toThrow(reason);
  });
});

describe("one shard of this wake", () => {
  test("runs the tasks the wake puts in it", () => {
    expect(chooseOperatorTasks({ shard: 0 }, GARDEN)).toEqual({ names: ["traces"], shard: 0 });
  });

  test.each([5, -1])("is refused when there is no shard %i", shard => {
    expect(() => chooseOperatorTasks({ shard }, GARDEN)).toThrow(`this wake has 1 shards, numbered from 0, so there is no shard ${shard}`);
  });
});
