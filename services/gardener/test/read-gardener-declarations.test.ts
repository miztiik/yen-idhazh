/** Does a wake read only the declarations its config names, refuse what breaks a contract, and never quote the file it refused? */
import { afterAll, describe, expect, test } from "bun:test";
import { GardenerDeclarationRefusal } from "../src/declare-gardener-refusals";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import {
  buildConfigFile, buildDeclaration, makeConfigRoot, removeConfigRoots, writeCommittedFile, writeGarden,
} from "./build-gardener-config";

const CONFIG_FILE = "gardener/config/idhazh_gardener.json";
// Text no refusal may repeat: a refusal names a file and a rule, and is not a copy of what the file said.
const MARKER = "marker-text-from-the-file";

afterAll(removeConfigRoots);

async function captureRefusal(root: string): Promise<GardenerDeclarationRefusal> {
  const refused = await readGardenerDeclarations(root).then(() => null, (error: unknown) => error);
  expect(refused).toBeInstanceOf(GardenerDeclarationRefusal);
  return refused as GardenerDeclarationRefusal;
}

describe("which files a wake reads", () => {
  test("reads the config and the declarations it names, in sorted order", async () => {
    const root = await makeConfigRoot();
    await writeGarden(root, 2, { traces: buildDeclaration("retention"), seen: buildDeclaration("retention", "paused") });

    const { config, tasks } = await readGardenerDeclarations(root);

    expect(config.shards).toBe(2);
    expect([...tasks.keys()]).toEqual(["seen", "traces"]);
    expect(tasks.get("seen")?.lifecycle_status).toBe("paused");
    expect(tasks.get("traces")?.kind).toBe("retention");
  });

  test("never opens a declaration the config does not name", async () => {
    const root = await makeConfigRoot();
    await writeGarden(root, 2, { traces: buildDeclaration("retention") });
    await writeCommittedFile(root, "gardener/unnamed.json", Uint8Array.of(0xff));

    expect([...(await readGardenerDeclarations(root)).tasks.keys()]).toEqual(["traces"]);
  });

  test("reads the config from its own folder and never from the old place at the config root", async () => {
    const root = await makeConfigRoot();
    await writeGarden(root, 2, { traces: buildDeclaration("retention") });
    await writeCommittedFile(root, "idhazh_gardener.json", "not JSON");

    expect((await readGardenerDeclarations(root)).config.shards).toBe(2);
  });

  test("a named declaration that is not there is refused, naming its file", async () => {
    const root = await makeConfigRoot();
    await writeGarden(root, 2, { traces: buildDeclaration("retention"), seen: buildDeclaration("retention") });
    await writeCommittedFile(root, CONFIG_FILE, JSON.stringify(buildConfigFile(2, ["seen", "traces", "trials"])));

    const refusal = await captureRefusal(root);

    expect(refusal.file).toBe("config/gardener/trials.json");
    expect(refusal.rule).toBe("is missing");
    expect(refusal.message).toBe("config/gardener/trials.json is missing");
  });

  test("a config that is not there is refused, naming its file", async () => {
    const refusal = await captureRefusal(await makeConfigRoot());

    expect(refusal.file).toBe("config/gardener/config/idhazh_gardener.json");
    expect(refusal.rule).toBe("is missing");
  });
});

describe("what the config may name", () => {
  test("a task named twice is refused by the config's own rule", async () => {
    const root = await makeConfigRoot();
    await writeCommittedFile(root, CONFIG_FILE, JSON.stringify(buildConfigFile(2, ["traces", "traces"])));

    const refusal = await captureRefusal(root);

    expect(refusal.file).toBe("config/gardener/config/idhazh_gardener.json");
    expect(refusal.rule).toBe("breaks its contract at task_names: task_names repeats a task");
  });

  test.each([
    ["a name with a capital", "Traces"],
    ["a name with an underscore", "traces_two"],
    ["a name that begins with a digit", "1traces"],
    ["a name that climbs out of the folder", "../traces"],
    ["an empty name", ""],
  ])("%s is refused before any path is made from it", async (_label, name) => {
    const root = await makeConfigRoot();
    await writeCommittedFile(root, CONFIG_FILE, JSON.stringify(buildConfigFile(2, [name])));

    const refusal = await captureRefusal(root);

    // Had a path been made from the name, the refusal would name that file as missing instead.
    expect(refusal.file).toBe("config/gardener/config/idhazh_gardener.json");
    expect(refusal.rule).toStartWith("breaks its contract at task_names.0: ");
  });

  test("attempts at or below shards is refused with the config's own sentence", async () => {
    const root = await makeConfigRoot();
    await writeCommittedFile(root, CONFIG_FILE, JSON.stringify({ ...buildConfigFile(5, []), attempts: 5 }));

    const refusal = await captureRefusal(root);

    expect(refusal.rule).toStartWith("breaks its contract at attempts: attempts must be above shards");
  });
});

describe("a declaration the planner never read before", () => {
  test("a key no contract declares is refused at plan time, though the planner reads two keys", async () => {
    const root = await makeConfigRoot();
    await writeGarden(root, 2, { traces: buildDeclaration("retention", "active", { [MARKER]: 1 }) });

    const refusal = await captureRefusal(root);

    expect(refusal.file).toBe("config/gardener/traces.json");
    expect(refusal.rule).toBe("breaks its contract at the top level: unrecognized_keys");
    expect(refusal.message).not.toContain(MARKER);
  });

  test("a value out of range is refused at the key that holds it", async () => {
    const root = await makeConfigRoot();
    await writeGarden(root, 2, { traces: buildDeclaration("retention", "active", { window: { unit: "days", value: 0 } }) });

    expect((await captureRefusal(root)).rule).toBe("breaks its contract at window.value: too_small");
  });

  test("a kind nobody declared is refused at its discriminator", async () => {
    const root = await makeConfigRoot();
    await writeGarden(root, 2, { traces: buildDeclaration("retention", "active", { kind: MARKER }) });

    const refusal = await captureRefusal(root);

    expect(refusal.rule).toBe("breaks its contract at kind: invalid_union");
    expect(refusal.message).not.toContain(MARKER);
  });

  test("a cross-field rule keeps the contract's own sentence", async () => {
    const root = await makeConfigRoot();
    await writeGarden(root, 2, { traces: buildDeclaration("retention", "active", { reads: ["state/traces/2026"] }) });

    expect((await captureRefusal(root)).rule).toContain("state/traces/2026 is in reads and one folder is or holds the other in owns");
  });
});

describe("text that is not JSON", () => {
  test.each([
    ["syntax the parser stops at", new TextEncoder().encode(`{"kind": ${MARKER}`)],
    ["bytes that are not UTF-8", Uint8Array.of(0x7b, 0xff, 0x7d)],
    ["a byte-order mark", new TextEncoder().encode("\uFEFF{}")],
  ])("%s is refused without quoting it", async (_label, contents) => {
    const root = await makeConfigRoot();
    await writeGarden(root, 2, { traces: buildDeclaration("retention") });
    await writeCommittedFile(root, "gardener/traces.json", contents);

    const refusal = await captureRefusal(root);

    expect(refusal.file).toBe("config/gardener/traces.json");
    expect(refusal.rule).toBe("is not valid JSON");
    expect(refusal.message).not.toContain(MARKER);
    expect(refusal.cause).toBeUndefined();
  });
});
