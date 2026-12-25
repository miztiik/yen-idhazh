/** Does the ledger door's input come from the committed config, and is a broken input refused by file and closed rule and never quoted? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { GardenerDeclarationRefusal } from "../src/declare-gardener-refusals";
import { readLedgerDoor } from "../src/read-ledger-door";
import { COMMITTED_CONFIG } from "./build-committed-task-run";
import { makeFolder, plantFiles, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const REGISTRY_FILE = "config/ledgers.json";
const APP_CONFIG_FILE = "config/idhazh.json";
// Text no refusal may repeat: a refusal names a file and a rule, and is not a copy of what the file said.
const MARKER = "marker-text-from-the-file";

const committed = (name: string): string => readFileSync(join(COMMITTED_CONFIG, name), "utf8");
const catalog = parseLedgerCatalog(JSON.parse(committed("ledgers.json")));
const APP_CONFIG = { ledger: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" } } as const;
const appConfigWith = (changes: Record<string, unknown>): string => JSON.stringify({ ledger: { ...APP_CONFIG.ledger, ...changes } });

// A config folder holding these two files, as text, so a test can break either on purpose.
async function aConfig(files: Record<string, string>): Promise<string> {
  const root = await makeFolder("gardener-door-");
  await plantFiles(root, files);
  return root;
}

async function captureRefusal(root: string, ledger: Parameters<typeof readLedgerDoor>[1] = "visual-prunes"): Promise<GardenerDeclarationRefusal> {
  const refused = await readLedgerDoor(root, ledger).then(() => null, (error: unknown) => error);
  expect(refused).toBeInstanceOf(GardenerDeclarationRefusal);
  return refused as GardenerDeclarationRefusal;
}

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

describe("an input the door cannot be built from is refused by its file and one closed rule", () => {
  test.each<[string, Record<string, string>, string, string]>([
    ["a registry that is missing", { "idhazh.json": JSON.stringify(APP_CONFIG) }, REGISTRY_FILE, "missing"],
    ["a registry that is not JSON", { "ledgers.json": "{not json", "idhazh.json": JSON.stringify(APP_CONFIG) }, REGISTRY_FILE, "not-json"],
    ["a registry that breaks its contract", { "ledgers.json": "{}", "idhazh.json": JSON.stringify(APP_CONFIG) }, REGISTRY_FILE, "ledger-registry-breaks-contract"],
    ["a registry that holds no ledger of the name", { "ledgers.json": JSON.stringify({ families: [] }), "idhazh.json": JSON.stringify(APP_CONFIG) }, REGISTRY_FILE, "ledger-not-raw-and-compact"],
    ["an app config that is missing", { "ledgers.json": committed("ledgers.json") }, APP_CONFIG_FILE, "missing"],
    ["an app config that is not JSON", { "ledgers.json": committed("ledgers.json"), "idhazh.json": "{not json" }, APP_CONFIG_FILE, "not-json"],
    ["an app config with no ledger settings", { "ledgers.json": committed("ledgers.json"), "idhazh.json": "{}" }, APP_CONFIG_FILE, "invalid_type@ledger"],
    ["a ledger format the typed writer cannot write", { "ledgers.json": committed("ledgers.json"), "idhazh.json": appConfigWith({ format: "json" }) }, APP_CONFIG_FILE, "invalid_value@ledger.format"],
    ["a compression the typed writer cannot write", { "ledgers.json": committed("ledgers.json"), "idhazh.json": appConfigWith({ compression_raw: "gzip" }) }, APP_CONFIG_FILE, "invalid_value@ledger.compression_raw"],
  ])("%s", async (_label, files, file, rule) => {
    const refused = await captureRefusal(await aConfig(files));

    expect([refused.file, refused.rule, refused.message]).toEqual([file, rule, `${file} ${rule}`]);
  });

  test("a ledger the registry keeps as a tree, with no raw files, is refused by the word that also refuses a ledger it does not hold", async () => {
    const root = await aConfig({ "ledgers.json": committed("ledgers.json"), "idhazh.json": JSON.stringify(APP_CONFIG) });

    const refused = await captureRefusal(root, "traces");

    expect([refused.file, refused.rule]).toEqual([REGISTRY_FILE, "ledger-not-raw-and-compact"]);
  });

  test.each<[string, Record<string, string>]>([
    ["a registry the parser refuses in a sentence that quotes a key of it", { "ledgers.json": JSON.stringify({ families: [], [MARKER]: true }), "idhazh.json": JSON.stringify(APP_CONFIG) }],
    ["a registry that is not JSON", { "ledgers.json": `{"families": ${MARKER}`, "idhazh.json": JSON.stringify(APP_CONFIG) }],
    ["an app config that is not JSON", { "ledgers.json": committed("ledgers.json"), "idhazh.json": `{"ledger": ${MARKER}` }],
    ["a writer setting the schema refuses", { "ledgers.json": committed("ledgers.json"), "idhazh.json": appConfigWith({ format: MARKER }) }],
  ])("%s is never quoted", async (_label, files) => {
    const refused = await captureRefusal(await aConfig(files));

    expect(refused.message).not.toContain(MARKER);
    expect(refused.cause).toBeUndefined();
  });
});
