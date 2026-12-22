/** Does the ledger door's input come from the committed config, and is a broken input refused by name and never quoted? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { GardenerDeclarationRefusal } from "../src/declare-gardener-refusals";
import { readLedgerDoor } from "../src/read-ledger-door";
import { COMMITTED_CONFIG } from "./build-committed-task-run";
import { makeFolder, plantFiles, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const committed = (name: string): string => readFileSync(join(COMMITTED_CONFIG, name), "utf8");
const catalog = parseLedgerCatalog(JSON.parse(committed("ledgers.json")));
const APP_CONFIG = { ledger: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" } } as const;

// A config folder holding these two files, as text, so a test can break either on purpose.
async function aConfig(files: Record<string, string>): Promise<string> {
  const root = await makeFolder("gardener-door-");
  await plantFiles(root, files);
  return root;
}

const refusalOf = async (root: string, ledger: Parameters<typeof readLedgerDoor>[1] = "visual-prunes") =>
  readLedgerDoor(root, ledger).then(() => null, (error: unknown) => error);

describe("a ledger's door", () => {
  test("is the registry entry the committed registry gives the ledger, with its family's status, and the writer's settings", async () => {
    const door = await readLedgerDoor(COMMITTED_CONFIG, "visual-prunes");

    const entry = catalog.require("visual-prunes");
    const family = catalog.families.find(candidate => candidate.ledgers.includes(entry));
    if (family === undefined) throw new Error("the committed registry holds visual-prunes in no family");
    expect(door.registryEntry).toEqual({
      name: "visual-prunes", family: family.name, grain: "raw-and-compact", lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
    });
    expect(door.ledgerSettings.format).toBe("parquet");
  });

  test("takes only the ledger settings of the app config, and not the rest of it", async () => {
    const root = await aConfig({ "ledgers.json": committed("ledgers.json"), "idhazh.json": JSON.stringify({ ...APP_CONFIG, anything: { else: true } }) });

    expect((await readLedgerDoor(root, "visual-prunes")).ledgerSettings).toEqual(APP_CONFIG.ledger);
  });
});

describe("an input the door cannot be built from is refused by name", () => {
  test.each<[string, Record<string, string>, string]>([
    ["a registry that is missing", { "idhazh.json": JSON.stringify(APP_CONFIG) }, "config/ledgers.json is missing"],
    ["a registry that is not JSON", { "ledgers.json": "{not json", "idhazh.json": JSON.stringify(APP_CONFIG) }, "config/ledgers.json is not valid JSON"],
    ["a registry that breaks its contract", { "ledgers.json": "{}", "idhazh.json": JSON.stringify(APP_CONFIG) }, "config/ledgers.json breaks the ledger registry contract"],
    ["an app config that is missing", { "ledgers.json": committed("ledgers.json") }, "config/idhazh.json is missing"],
    ["an app config with no ledger settings", { "ledgers.json": committed("ledgers.json"), "idhazh.json": "{}" }, "config/idhazh.json does not give the ledger writer settings"],
    ["a ledger format the typed writer cannot write", { "ledgers.json": committed("ledgers.json"), "idhazh.json": JSON.stringify({ ledger: { ...APP_CONFIG.ledger, format: "json" } }) }, "config/idhazh.json does not give the ledger writer settings"],
  ])("%s", async (_label, files, message) => {
    const refused = await refusalOf(await aConfig(files));

    expect(refused).toBeInstanceOf(GardenerDeclarationRefusal);
    expect((refused as Error).message).toContain(message);
  });

  test("a ledger the registry keeps as a tree, with no raw files, is no ledger the door writes", async () => {
    const root = await aConfig({ "ledgers.json": committed("ledgers.json"), "idhazh.json": JSON.stringify(APP_CONFIG) });

    const refused = await refusalOf(root, "traces");

    expect(refused).toBeInstanceOf(GardenerDeclarationRefusal);
    expect((refused as Error).message).toBe("config/ledgers.json does not register traces as a raw-and-compact ledger");
  });

  test("a refusal names the file and the rule and never quotes what the file said", async () => {
    const root = await aConfig({ "ledgers.json": JSON.stringify({ families: [], "SECRET-KEY-TEXT": "SECRET-VALUE-TEXT" }), "idhazh.json": JSON.stringify(APP_CONFIG) });

    const refused = await refusalOf(root);

    expect(refused).toBeInstanceOf(GardenerDeclarationRefusal);
    expect((refused as Error).message).not.toMatch(/SECRET/);
  });
});
