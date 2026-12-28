import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PublicationInventoryDefaults } from "../../../packages/common-contracts/src/schemas/publication-inventory.schema";
import {
  installPublicationSeed, runInventoryCommand, upgradePublicationInventory,
} from "../src/upgrade-publication-inventory";

const scratchRoots: string[] = [];
const digestPath = "digest/2026/12/19/digest.json";
const day = JSON.stringify({
  date: "2026-12-19", generated_at: "2026-12-19T11:00:00Z", partial: false, items_planned: 1, items_failed: 0,
  runs: [{ n: 1, at: "2026-12-19T11:00:00Z", items_added: 1, run_id: "2026-12-19-1" }],
  verticals: [{ id: "world", display_name: "World", count: 1 }],
  items: [{
    item_id: "world-0123456789abcdef", vertical: "world", title: "A measured policy change",
    source_url: "https://example.test/policy", source_id: "example", source_name: "Example",
    summary: "The public agency approved a measured policy change.", band: "high", introduced_by_run: 1,
  }],
});

async function roots(): Promise<{ publicRoot: string; stateRoot: string; work: string }> {
  const work = await mkdtemp(join(import.meta.dir, ".upgrade-publication-inventory-"));
  scratchRoots.push(work);
  return { work, publicRoot: join(work, "public"), stateRoot: join(work, "state") };
}

async function put(root: string, path: string, value: string): Promise<number> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), value);
  return Buffer.byteLength(value);
}

afterEach(async () => {
  await Promise.all(scratchRoots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

test("an inventory of bare names is measured from only the files it names", async () => {
  const { publicRoot, stateRoot } = await roots();
  const bytes = await put(publicRoot, digestPath, day);
  const stateBytes = await put(stateRoot, "raw/feed-health/a.parquet", "named");
  await put(publicRoot, "not-named.json", "{}");
  await put(publicRoot, "publication.json", JSON.stringify({
    version: "2026-10-03", changelog: [{ version: "2026-10-03", change: "Initial shape", why: "Named reads" }],
    dates: ["2026-12-19"], files: [digestPath, "state/raw/feed-health/a.parquet"],
  }));

  await expect(upgradePublicationInventory({ publicRoot })).rejects.toThrow("state_root is required");
  const inventory = await upgradePublicationInventory({ publicRoot, stateRoot });

  expect(inventory.version).toBe(PublicationInventoryDefaults.version);
  expect(inventory.entries).toEqual([
    { root: "public", path: digestPath, bytes, items: 1 },
    { root: "state", path: "raw/feed-health/a.parquet", bytes: stateBytes, items: 0 },
  ]);
  expect([inventory.total_bytes, inventory.total_items]).toEqual([bytes, 1]);
  expect(JSON.parse(await readFile(join(publicRoot, "publication.json"), "utf8"))).toEqual(inventory);
});

test("a seed is installed only when every named file exists, and never over another", async () => {
  const { publicRoot } = await roots();
  const seed = {
    ...PublicationInventoryDefaults, entries: [{ root: "public", path: "source-health.json", bytes: 3, items: 0 }],
    total_bytes: 3,
  };
  await expect(installPublicationSeed({ publicRoot, seed })).rejects.toThrow("seed names missing public files");
  await put(publicRoot, "source-health.json", "{}\n");
  await installPublicationSeed({ publicRoot, seed });
  await expect(installPublicationSeed({ publicRoot, seed })).rejects.toThrow("already exists");
});

test("the command seeds from a named path list and starts an empty tree", async () => {
  const { publicRoot, work } = await roots();
  await put(publicRoot, digestPath, day);
  await put(work, "public-files.txt", `\uFEFF${digestPath}\r\n`);

  await runInventoryCommand(["--public-root", publicRoot, "--paths", join(work, "public-files.txt")]);
  const seeded = JSON.parse(await readFile(join(publicRoot, "publication.json"), "utf8"));
  expect([seeded.dates, seeded.total_items]).toEqual([["2026-12-19"], 1]);

  const empty = join(work, "empty");
  await mkdir(empty);
  await runInventoryCommand(["--public-root", empty, "--empty"]);
  expect(JSON.parse(await readFile(join(empty, "publication.json"), "utf8")).dates).toEqual([]);
  await expect(runInventoryCommand(["--public-root", empty])).rejects.toThrow("exactly one of");
});
