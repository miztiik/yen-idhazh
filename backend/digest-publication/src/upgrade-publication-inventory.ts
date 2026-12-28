/** How does publication.json come to exist, or move to the current shape, from explicitly named files?
 *
 * Run from the repository root, by hand. It lists nothing and runs no Git: it
 * measures only the files its input names.
 *
 *   bun run --no-install backend/digest-publication/src/upgrade-publication-inventory.ts \
 *     --public-root frontend/public --upgrade
 */
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { DateStampSchema, RelPathSchema } from "../../../packages/common-contracts/src/schemas/primitives";
import { PublicationEntryInputSchema } from "../../../packages/common-contracts/src/schemas/publication-input.schema";
import { PublicationInventoryDefaults } from "../../../packages/common-contracts/src/schemas/publication-inventory.schema";
import { writeAtomically } from "../../../packages/ledger-file-writer/src/atomic-file";
import { serializeInventory, validateInventory, writeNamedPublicationInventory } from "./record-digest-inventory";

const INVENTORY_FILENAME = "publication.json";
type Inventory = ReturnType<typeof validateInventory>;

// The first shape listed bare file names; only this migration reads it.
const LegacyPublicationInventorySchema = z.strictObject({
  version: z.string(),
  changelog: z.array(z.strictObject({ version: z.string(), change: z.string(), why: z.string() })),
  dates: z.array(DateStampSchema),
  files: z.array(RelPathSchema),
  entries: z.array(PublicationEntryInputSchema).default([]),
  state_files: z.array(RelPathSchema).default([]),
  total_bytes: z.int().default(0),
  total_items: z.int().default(0),
});

const digestPath = (date: string) => `digest/${date.replaceAll("-", "/")}/digest.json`;
const measure = async (root: string, path: string) => (await stat(join(root, ...path.split("/")))).size;

async function refuseExisting(publicRoot: string): Promise<void> {
  if (await Bun.file(join(publicRoot, INVENTORY_FILENAME)).exists()) {
    throw new Error("publication.json already exists; update it through its writer");
  }
}

function requireStateRoot(names: readonly string[], stateRoot: string | undefined): void {
  if (names.length && stateRoot === undefined) throw new Error("state_root is required for named state files");
}

async function requireFiles(root: string, names: readonly string[], kind: "public" | "state"): Promise<void> {
  const present = await Promise.all(names.map(name => Bun.file(join(root, ...name.split("/"))).exists()));
  const missing = names.filter((_, index) => !present[index]);
  if (missing.length) throw new Error(`seed names missing ${kind} files: ${missing.join(", ")}`);
}

/** Install a prepared inventory after checking that every file it names is there. */
export async function installPublicationSeed(input: {
  publicRoot: string; stateRoot?: string | undefined; seed: unknown;
}): Promise<Inventory> {
  await refuseExisting(input.publicRoot);
  const seed = validateInventory(input.seed);
  const names = (root: "public" | "state") => (seed.entries ?? []).filter(entry => entry.root === root).map(entry => entry.path);
  await requireFiles(input.publicRoot, names("public"), "public");
  requireStateRoot(names("state"), input.stateRoot);
  if (input.stateRoot !== undefined) await requireFiles(input.stateRoot, names("state"), "state");
  await writeAtomically(join(input.publicRoot, INVENTORY_FILENAME), serializeInventory(seed));
  return seed;
}

/** Measure a named list of files to seed every day it holds. */
export async function seedPublicationFromPaths(input: {
  publicRoot: string; stateRoot?: string | undefined; paths: readonly string[]; statePaths?: readonly string[];
}): Promise<Inventory> {
  await refuseExisting(input.publicRoot);
  const statePaths = input.statePaths ?? [];
  requireStateRoot(statePaths, input.stateRoot);
  return writeNamedPublicationInventory({
    publicRoot: input.publicRoot, stateRoot: input.stateRoot ?? input.publicRoot,
    publicFiles: input.paths, stateFiles: statePaths,
  });
}

/** Move an inventory of bare file names to measured entries, reading only the files it names. */
export async function upgradePublicationInventory(input: {
  publicRoot: string; stateRoot?: string | undefined;
}): Promise<Inventory> {
  const target = join(input.publicRoot, INVENTORY_FILENAME);
  const legacy = LegacyPublicationInventorySchema.parse(JSON.parse(await readFile(target, "utf8")));
  const digests = new Set(legacy.dates.map(digestPath));
  const stateNames = [...new Set([
    ...legacy.state_files,
    ...legacy.files.filter(name => name.startsWith("state/")).map(name => name.slice("state/".length)),
  ])].sort();
  requireStateRoot(stateNames, input.stateRoot);
  const entries: NonNullable<Inventory["entries"]> = [];
  for (const path of legacy.files.filter(name => !name.startsWith("state/"))) {
    const bytes = await measure(input.publicRoot, path);
    const items = digests.has(path)
      ? DigestDaySchema.parse(JSON.parse(await readFile(join(input.publicRoot, path), "utf8"))).items.length
      : 0;
    entries.push({ root: "public", path, bytes, items });
  }
  for (const path of stateNames) {
    entries.push({ root: "state", path, bytes: await measure(input.stateRoot!, path), items: 0 });
  }
  const publicEntries = entries.filter(entry => entry.root === "public");
  const inventory = validateInventory({
    ...PublicationInventoryDefaults, dates: legacy.dates, entries,
    total_bytes: publicEntries.reduce((sum, entry) => sum + entry.bytes, 0),
    total_items: publicEntries.reduce((sum, entry) => sum + entry.items, 0),
  });
  await writeAtomically(target, serializeInventory(inventory));
  return inventory;
}

async function readPathList(file: string): Promise<string[]> {
  const lines = (await readFile(file, "utf8")).replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

export async function runInventoryCommand(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: {
    "public-root": { type: "string" }, "state-root": { type: "string" }, "state-paths": { type: "string" },
    seed: { type: "string" }, empty: { type: "boolean", default: false },
    upgrade: { type: "boolean", default: false }, paths: { type: "string" },
  } });
  const publicRoot = values["public-root"];
  const stateRoot = values["state-root"];
  const modes = [values.seed !== undefined, values.empty, values.upgrade, values.paths !== undefined];
  if (publicRoot === undefined || modes.filter(Boolean).length !== 1) {
    throw new Error("name --public-root and exactly one of --seed FILE, --empty, --upgrade or --paths FILE");
  }
  if (values.upgrade) {
    await upgradePublicationInventory({ publicRoot, stateRoot });
    return;
  }
  if (values.paths !== undefined) {
    await seedPublicationFromPaths({
      publicRoot, stateRoot, paths: await readPathList(values.paths),
      statePaths: values["state-paths"] === undefined ? [] : await readPathList(values["state-paths"]),
    });
    return;
  }
  const seed = values.seed === undefined
    ? { ...PublicationInventoryDefaults }
    : JSON.parse(await readFile(values.seed, "utf8"));
  await installPublicationSeed({ publicRoot, stateRoot, seed });
}

if (import.meta.main) {
  try {
    await runInventoryCommand(Bun.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
