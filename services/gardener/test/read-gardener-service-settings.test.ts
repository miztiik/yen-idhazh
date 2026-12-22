/** Does the committed service file parse, and does a file that breaks its contract fail before any bound is used? */
import { afterAll, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_SHARD_TIMEOUT_MS, GardenerServiceSettingsSchema, readGardenerServiceSettings } from "../src/read-gardener-service-settings";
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

  test("a missing key is refused: every bound is declared and none has a default in code, but the shard's own time limit", async () => {
    const root = await makeCheckoutRoot();
    const { body_timeout_ms: _left, ...rest } = JSON.parse(await readFile(join(COMMITTED_CONFIG, "gardener-service.json"), "utf8"));
    await writeCommittedFile(join(root, "config"), "gardener-service.json", JSON.stringify(rest));

    await expect(readGardenerServiceSettings(root)).rejects.toThrow();
  });

  test("the shard's time limit is committed, positive, and the default the schema falls back to when a file leaves it out", async () => {
    const root = await makeCheckoutRoot();
    const { shard_timeout_ms: committed, ...rest } = JSON.parse(await readFile(join(COMMITTED_CONFIG, "gardener-service.json"), "utf8"));
    await writeCommittedFile(join(root, "config"), "gardener-service.json", JSON.stringify(rest));

    expect(committed).toBe(DEFAULT_SHARD_TIMEOUT_MS);
    expect((await readGardenerServiceSettings(root)).shard_timeout_ms).toBe(DEFAULT_SHARD_TIMEOUT_MS);
    expect((await readGardenerServiceSettings(REPOSITORY_ROOT)).shard_timeout_ms).toBe(committed);
  });

  test.each([
    ["zero", 0],
    ["a fraction of a millisecond", 0.5],
    ["more than a timer can hold", 2 ** 31],
    ["text", "18m"],
  ])("a shard time limit of %s is refused", (_name, shard_timeout_ms) => {
    const committed = {
      version: "2026-12-22", max_request_bytes: 1, max_response_bytes: 1, body_timeout_ms: 1, plan_timeout_ms: 1,
      history_check_timeout_ms: 1, history_rewrite_timeout_ms: 1, max_diagnostic_bytes: 1, max_event_bytes: 1,
    };

    expect(GardenerServiceSettingsSchema.safeParse({ ...committed, shard_timeout_ms: 1 }).success).toBe(true);
    expect(GardenerServiceSettingsSchema.safeParse({ ...committed, shard_timeout_ms }).success).toBe(false);
  });
});
