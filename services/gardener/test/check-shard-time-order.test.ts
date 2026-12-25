/** Does a shard's time budget have to end before the owner stops waiting for it, and do the committed numbers keep that order? */
import { afterAll, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { checkShardTimeOrder } from "../src/check-shard-time-order";
import { GardenerDeclarationRefusal } from "../src/declare-gardener-refusals";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { COMMITTED_CONFIG, REPOSITORY_ROOT } from "./build-gardener-service";
import { makeFolder, plantFiles, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const MINUTE = 60_000;
const SERVICE_SETTINGS = "config/gardener-service.json";
const CONFIG = "config/gardener/config/idhazh_gardener.json";

const committedSettings = async (): Promise<Record<string, unknown>> => JSON.parse(await readFile(join(COMMITTED_CONFIG, "gardener-service.json"), "utf8"));

// A checkout holding only the service settings, with these changes, since that is the one file the check reads.
async function checkoutWith(settings: Record<string, unknown>): Promise<string> {
  const root = await makeFolder();
  await plantFiles(root, { [SERVICE_SETTINGS]: JSON.stringify({ ...(await committedSettings()), ...settings }) });
  return root;
}

async function refusalOf(root: string, minutes: number): Promise<{ file: string; rule: string } | null> {
  try {
    await checkShardTimeOrder(root, minutes);
    return null;
  } catch (error) {
    if (error instanceof GardenerDeclarationRefusal) return { file: error.file, rule: error.rule };
    throw error;
  }
}

describe("a shard's time budget against the owner's wait", () => {
  test.each([
    ["well below the wait", 12, 18 * MINUTE],
    ["a minute below the wait", 17, 18 * MINUTE],
    ["a millisecond below the wait", 1, MINUTE + 1],
  ])("%s is let through", async (_name, minutes, wait) => {
    expect(await refusalOf(await checkoutWith({ shard_timeout_ms: wait }), minutes)).toBeNull();
  });

  test.each([
    ["equal to the wait, which leaves no time to land", 18, 18 * MINUTE],
    ["past the wait", 19, 18 * MINUTE],
    ["a minute and a wait of a minute", 1, MINUTE],
    ["a minute and a wait of a millisecond", 1, 1],
  ])("%s is refused as the Gardener config, by one closed word", async (_name, minutes, wait) => {
    expect(await refusalOf(await checkoutWith({ shard_timeout_ms: wait }), minutes)).toEqual({ file: CONFIG, rule: "shard-budget-past-owner-timeout" });
  });

  test("reads the owner's wait from the service settings, and names that file when it cannot", async () => {
    const missing = await makeFolder();
    const notJson = await makeFolder();
    await plantFiles(notJson, { [SERVICE_SETTINGS]: "{" });
    const broken = await makeFolder();
    await plantFiles(broken, { [SERVICE_SETTINGS]: JSON.stringify({ ...(await committedSettings()), max_request_bytes: "big" }) });

    expect(await refusalOf(missing, 12)).toEqual({ file: SERVICE_SETTINGS, rule: "missing" });
    expect(await refusalOf(notJson, 12)).toEqual({ file: SERVICE_SETTINGS, rule: "not-json" });
    expect(await refusalOf(broken, 12)).toEqual({ file: SERVICE_SETTINGS, rule: "invalid_type@max_request_bytes" });
  });

  test("keeps the committed budget below the committed wait, so the first wake does not refuse itself", async () => {
    const { config } = await readGardenerDeclarations(COMMITTED_CONFIG);

    await expect(checkShardTimeOrder(REPOSITORY_ROOT, config.max_shard_minutes)).resolves.toBeUndefined();
  });
});
