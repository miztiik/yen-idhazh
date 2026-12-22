/** Does the committed service file parse, and does a file that breaks its contract fail before any bound is used? */
import { afterAll, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { GardenerServiceSettingsSchema, readGardenerServiceSettings } from "../src/read-gardener-service-settings";
import { writeCommittedFile } from "./build-gardener-config";
import { COMMITTED_CONFIG, makeCheckoutRoot, removeCheckoutRoots, REPOSITORY_ROOT } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

describe("config/gardener-service.json", () => {
  test("the committed file is read under a checkout, and every bound in it is positive", async () => {
    const settings = await readGardenerServiceSettings(REPOSITORY_ROOT);

    expect(settings).toEqual(GardenerServiceSettingsSchema.parse(JSON.parse(await readFile(join(COMMITTED_CONFIG, "gardener-service.json"), "utf8"))));
    expect(Object.values(settings).filter(value => typeof value === "number").every(value => value > 0)).toBe(true);
  });

  test.each([
    ["a key it does not declare", { extra: 1 }],
    ["a bound of zero", { max_request_bytes: 0 }],
    ["a bound that is not a whole number", { plan_timeout_ms: 1.5 }],
    ["another version", { version: "2026-12-20" }],
  ])("%s is refused", async (_name, change) => {
    const root = await makeCheckoutRoot();
    const committed = JSON.parse(await readFile(join(COMMITTED_CONFIG, "gardener-service.json"), "utf8"));
    await writeCommittedFile(join(root, "config"), "gardener-service.json", JSON.stringify({ ...committed, ...change }));

    await expect(readGardenerServiceSettings(root)).rejects.toThrow();
  });

  test("a missing key is refused: every bound is declared and none has a default in code", async () => {
    const root = await makeCheckoutRoot();
    const { body_timeout_ms: _left, ...rest } = JSON.parse(await readFile(join(COMMITTED_CONFIG, "gardener-service.json"), "utf8"));
    await writeCommittedFile(join(root, "config"), "gardener-service.json", JSON.stringify(rest));

    await expect(readGardenerServiceSettings(root)).rejects.toThrow();
  });
});
