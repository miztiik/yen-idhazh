import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { PublicationInventoryDefaults } from "../../../packages/common-contracts/src/schemas/publication-inventory.schema";
import { measureDigestPayloadInventory } from "../src/measure-digest-payload-inventory";
import {
  recordDigestDayInventory,
  recordDigestMonthInventory,
  writeNamedPublicationInventory,
} from "../src/record-digest-inventory";

type Inventory = Awaited<ReturnType<typeof recordDigestMonthInventory>>;
type InventoryEntry = NonNullable<Inventory["entries"]>[number];

const scratchRoots: string[] = [];

async function createPublicRoot(): Promise<string> {
  const root = await mkdtemp(join(import.meta.dir, ".record-digest-inventory-"));
  scratchRoots.push(root);
  const publicRoot = join(root, "public");
  await mkdir(publicRoot);
  await writeFile(
    join(publicRoot, "publication.json"),
    `${JSON.stringify(PublicationInventoryDefaults, null, 2)}\n`,
  );
  return publicRoot;
}

async function writeNamedFile(root: string, path: string, value: string): Promise<number> {
  const target = join(root, ...path.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, value);
  return Buffer.byteLength(value);
}

afterEach(async () => {
  await Promise.all(scratchRoots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

describe("digest publication inventory", () => {
  test("builds a fixture inventory from named files and refuses a mismatched day", async () => {
    const publicRoot = await createPublicRoot();
    const stateRoot = join(dirname(publicRoot), "state");
    const digestPath = "digest/2026/12/19/digest.json";
    const statePath = "raw/feed-health/2026/12/19/evidence.parquet";
    const day = {
      date: "2026-12-19", generated_at: "2026-12-19T11:00:00Z",
      partial: false, items_planned: 0, items_failed: 0,
      runs: [{ n: 1, at: "2026-12-19T11:00:00Z", items_added: 0 }],
      verticals: [], items: [],
    };
    const bytes = await writeNamedFile(publicRoot, digestPath, JSON.stringify(day));
    const stateBytes = await writeNamedFile(stateRoot, statePath, "named evidence");
    await writeNamedFile(publicRoot, "digest/unreferenced.json", "{}");
    const input = { publicRoot, stateRoot, publicFiles: [digestPath], stateFiles: [statePath] };
    const inventory = await writeNamedPublicationInventory(input);
    expect(inventory.dates).toEqual([day.date]);
    expect(inventory.entries).toEqual([
      { root: "public", path: digestPath, bytes, items: 0 },
      { root: "state", path: statePath, bytes: stateBytes, items: 0 },
    ]);
    expect(inventory.total_bytes).toBe(bytes);

    const wrongPath = "digest/2026/12/18/digest.json";
    await writeNamedFile(publicRoot, wrongPath, JSON.stringify(day));
    await expect(writeNamedPublicationInventory({
      ...input, publicFiles: [wrongPath],
    })).rejects.toThrow("does not match its UTC day");
    expect(JSON.parse(await readFile(join(publicRoot, "publication.json"), "utf8"))).toEqual(inventory);
  });

  test("records the validated day, run and chart names without scanning other files", async () => {
    const publicRoot = await createPublicRoot();
    const day = {
      date: "2026-12-19",
      generated_at: "2026-12-19T11:00:00Z",
      partial: false,
      items_planned: 1,
      items_failed: 0,
      retention_window_months: -1,
      runs: [{
        n: 1,
        at: "2026-12-19T11:00:00Z",
        items_added: 1,
        run_id: "2026-12-19-1",
      }],
      verticals: [{ id: "world", display_name: "World", count: 1 }],
      items: [{
        item_id: "world-0123456789abcdef",
        vertical: "world",
        title: "A measured policy change",
        source_url: "https://example.test/policy",
        source_id: "example",
        source_name: "Example",
        summary: "The public agency approved a measured policy change.",
        band: "high",
        introduced_by_run: 1,
        visual: { state: "rendered", data_path: "elsewhere/claimed.json", alt: "Chart" },
      }],
    };
    const digestPath = "digest/2026/12/19/digest.json";
    const runPath = "digest/2026/12/19/run.json";
    const chartPath = "digest/2026/12/19/world-0123456789abcdef.json";
    const digestBytes = await writeNamedFile(publicRoot, digestPath, "{}\n");
    const runBytes = await writeNamedFile(publicRoot, runPath, "{}\n");
    const chartBytes = await writeNamedFile(publicRoot, chartPath, "{}\n");
    await writeNamedFile(publicRoot, "digest/2026/12/19/unreferenced.json", "{}\n");

    const inventory = await recordDigestDayInventory(publicRoot, day);

    expect(inventory.dates).toEqual(["2026-12-19"]);
    expect(inventory.entries).toEqual([
      { root: "public", path: digestPath, bytes: digestBytes, items: 1 },
      { root: "public", path: runPath, bytes: runBytes, items: 0 },
      { root: "public", path: chartPath, bytes: chartBytes, items: 0 },
    ]);
    expect(inventory.total_bytes).toBe(digestBytes + runBytes + chartBytes);
    expect(inventory.total_items).toBe(1);
    const persisted = await readFile(join(publicRoot, "publication.json"), "utf8");
    expect(JSON.parse(persisted)).toEqual(inventory);
    expect(persisted.endsWith("\n")).toBe(true);

    const parsed = DigestDaySchema.parse(day);
    expect(measureDigestPayloadInventory({
      base: { inventory: PublicationInventoryDefaults, dayFileSizes: new Map() },
      day: parsed, dayJson: "{}\n", chartWrites: [{ path: chartPath, bytes: Buffer.from("{}\n") }],
    })).toEqual({ site_bytes: digestBytes + chartBytes, site_files: 2 });

    const heldRunBytes = await writeNamedFile(publicRoot, runPath, "{ \"runs\": [] }\n");
    expect(measureDigestPayloadInventory({
      base: { inventory, dayFileSizes: new Map([
        [digestPath, digestBytes], [runPath, heldRunBytes], [chartPath, chartBytes],
      ]) },
      day: parsed, dayJson: null, chartWrites: [],
    })).toEqual({ site_bytes: digestBytes + heldRunBytes + chartBytes, site_files: 3 });
  });

  test("retires the pictures older than the recorded day's window and keeps their days published", async () => {
    const publicRoot = await createPublicRoot();
    const oldDay = "digest/2025/11/19";
    const keptDay = "digest/2025/11/20";
    const entry = async (path: string, items = 0): Promise<InventoryEntry> =>
      ({ root: "public", path, bytes: await writeNamedFile(publicRoot, path, "{}\n"), items });
    // 2025-11-20 is thirteen thirty-day months before 2026-12-15.
    const previous = [
      await entry(`${oldDay}/digest.json`, 1),
      await entry(`${oldDay}/world-0123456789abcdef.json`),
      await entry(`${keptDay}/digest.json`, 1),
      await entry(`${keptDay}/world-0123456789abcdeg.json`),
    ].sort((left, right) => (left.path < right.path ? -1 : 1));
    const total = previous.reduce((sum, each) => sum + each.bytes, 0);
    await writeFile(join(publicRoot, "publication.json"), `${JSON.stringify({
      ...PublicationInventoryDefaults, dates: ["2025-11-20", "2025-11-19"], entries: previous, total_bytes: total, total_items: 2,
    }, null, 2)}\n`);
    const day = {
      date: "2026-12-15", generated_at: "2026-12-15T11:00:00Z", partial: false, items_planned: 0, items_failed: 0,
      retention_window_months: 13, runs: [{ n: 1, at: "2026-12-15T11:00:00Z", items_added: 0 }], verticals: [], items: [],
    };
    await writeNamedFile(publicRoot, "digest/2026/12/15/digest.json", "{}\n");

    const inventory = await recordDigestDayInventory(publicRoot, day);

    expect(inventory.entries?.map(each => each.path)).toEqual([
      `${oldDay}/digest.json`, `${keptDay}/digest.json`, `${keptDay}/world-0123456789abcdeg.json`, "digest/2026/12/15/digest.json",
    ]);
    expect(inventory.dates).toEqual(["2026-12-15", "2025-11-20", "2025-11-19"]);
  });

  test("refreshes only the configured month projections and preserves other inventory entries", async () => {
    const publicRoot = await createPublicRoot();
    const previousDay = "2026-12-18";
    const digestPath = "digest/2026/12/18/digest.json";
    const previousBytes = await writeNamedFile(publicRoot, digestPath, "{}\n");
    const stateEntry: InventoryEntry = {
      root: "state",
      path: "raw/feed-health/2026/12/18/evidence.parquet",
      bytes: 7,
      items: 0,
    };
    const seed = {
      ...PublicationInventoryDefaults,
      dates: [previousDay],
      entries: [
        { root: "public" as const, path: digestPath, bytes: previousBytes, items: 1 },
        stateEntry,
      ],
      total_bytes: previousBytes,
      total_items: 1,
    };
    await writeFile(join(publicRoot, "publication.json"), `${JSON.stringify(seed, null, 2)}\n`);

    const paths = [
      "assist/index/2026-12.json",
      "assist/index/2026-12.bin",
      "console/band.json",
      "source-health.json",
    ];
    const sizes = await Promise.all(paths.map((path, index) =>
      writeNamedFile(publicRoot, path, `projection-${index}\n`),
    ));
    await writeNamedFile(publicRoot, "console/not-a-projection.json", "{}\n");

    const inventory = await recordDigestMonthInventory(publicRoot, "2026-12");

    expect(inventory.dates).toEqual([previousDay]);
    const expectedEntries: InventoryEntry[] = [
      { root: "public" as const, path: digestPath, bytes: previousBytes, items: 1 },
      ...paths.map((path, index) => ({
        root: "public" as const,
        path,
        bytes: sizes[index]!,
        items: 0,
      })),
      stateEntry,
    ].sort((left, right) =>
      (left.root < right.root ? -1 : left.root > right.root ? 1 : 0)
      || (left.path < right.path ? -1 : left.path > right.path ? 1 : 0),
    );
    expect(inventory.entries).toEqual(expectedEntries);
    expect(inventory.total_bytes).toBe(previousBytes + sizes.reduce((sum, size) => sum + size, 0));
    expect(inventory.total_items).toBe(1);
    expect(inventory.entries?.some(entry => entry.path === "console/not-a-projection.json")).toBe(false);
  });

  test("rejects a month that cannot name a real UTC calendar month", async () => {
    const publicRoot = await createPublicRoot();
    await expect(recordDigestMonthInventory(publicRoot, "2026-13")).rejects.toThrow();
  });
});
