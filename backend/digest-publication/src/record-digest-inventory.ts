/** Refresh the named public inventory entries owned by one digest publication. */
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  PublicationInventoryDefaults,
  PublicationInventorySchema,
} from "../../../packages/common-contracts/src/schemas/publication-inventory.schema";
import {
  DigestDaySchema,
  type DigestDay,
} from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { NativeRelativePathSchema } from "../../../packages/common-contracts/src/schemas/publication-input.schema";
import { DateStampSchema, DigestItemIdSchema } from "../../../packages/common-contracts/src/schemas/primitives";
import { firstPictureDayKept } from "../../../packages/common-contracts/src/declare-picture-window";
import { writeAtomically } from "../../../packages/ledger-file-writer/src/atomic-file";

const INVENTORY_FILENAME = "publication.json";
const DIGEST_DIRECTORY = "digest";
const RUN_FILENAME = "run.json";
const DIGEST_FILENAME = "digest.json";
const INDEX_DIRECTORY = "assist/index";
const CONSOLE_DIRECTORY = "console";
const BAND_FILENAME = "band.json";
const SOURCE_HEALTH_FILENAME = "source-health.json";
const RECORD_LISTS = new Set(["entries", "changelog"]);

type Inventory = ReturnType<typeof PublicationInventorySchema.parse>;
type InventoryEntry = NonNullable<Inventory["entries"]>[number];
type CompleteInventory = Omit<Inventory, "changelog" | "entries"> & {
  changelog: NonNullable<Inventory["changelog"]>;
  entries: NonNullable<Inventory["entries"]>;
};

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareEntries(left: InventoryEntry, right: InventoryEntry): number {
  return compareText(left.root, right.root) || compareText(left.path, right.path);
}

function validDate(value: string): string {
  const parsed = DateStampSchema.parse(value);
  const date = new Date(`${parsed}T00:00:00.000Z`);
  if (
    !Number.isFinite(date.getTime())
    || date.getUTCFullYear() < 1
    || date.toISOString().slice(0, 10) !== parsed
  ) {
    throw new Error(`invalid UTC date: ${parsed}`);
  }
  return parsed;
}

function validMonth(value: string): string {
  if (!/^\d{4}-\d{2}$/.test(value)) throw new Error("month must be YYYY-MM");
  validDate(`${value}-01`);
  return value;
}

function renderRecord(value: Record<string, unknown>): string {
  const members = Object.keys(value).sort(compareText).map(key => {
    const encoded = JSON.stringify(value[key]);
    if (encoded === undefined) throw new Error("publication inventory contains an undefined value");
    return `${JSON.stringify(key)}: ${encoded}`;
  });
  return `{${members.join(", ")}}`;
}

function renderJson(value: unknown, indent = "", key?: string): string {
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const records = RECORD_LISTS.has(key ?? "") && value.every(
      entry => entry !== null && typeof entry === "object" && !Array.isArray(entry),
    );
    const step = `${indent}  `;
    const items = value.map(entry => records
      ? `${step}${renderRecord(entry as Record<string, unknown>)}`
      : `${step}${renderJson(entry, step)}`);
    return `[\n${items.join(",\n")}\n${indent}]`;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort(compareText);
    if (keys.length === 0) return "{}";
    const step = `${indent}  `;
    const members = keys.map(name =>
      `${step}${JSON.stringify(name)}: ${renderJson(record[name], step, name)}`,
    );
    return `{\n${members.join(",\n")}\n${indent}}`;
  }
  const encoded = JSON.stringify(value);
  if (encoded === undefined) throw new Error("publication inventory contains an undefined value");
  return encoded;
}

export function serializeInventory(inventory: Inventory): Uint8Array {
  return Buffer.from(`${renderJson(inventory)}\n`, "utf8");
}

export function validateInventory(value: unknown): Inventory {
  const parsed = PublicationInventorySchema.parse(value);
  if (parsed.version !== PublicationInventoryDefaults.version) {
    throw new Error("publication.json needs a named-file migration");
  }
  const inventory: CompleteInventory = {
    ...PublicationInventoryDefaults,
    ...parsed,
    changelog: parsed.changelog ?? PublicationInventoryDefaults.changelog,
    entries: [...(parsed.entries ?? [])],
  };
  if (inventory.changelog[0]?.version !== inventory.version) {
    throw new Error("publication.json version does not match its newest changelog entry");
  }
  const dates = inventory.dates.map(validDate);
  if (dates.some((date, index) => index > 0 && dates[index - 1]! <= date)) {
    throw new Error("publication.json dates must be unique and newest first");
  }
  const orderedEntries = [...inventory.entries].sort(compareEntries);
  if (inventory.entries.some((entry, index) => compareEntries(entry, orderedEntries[index]!) !== 0)) {
    throw new Error("publication.json entries must be unique and sorted by root and path");
  }
  if (new Set(inventory.entries.map(entry => `${entry.root}/${entry.path}`)).size !== inventory.entries.length) {
    throw new Error("publication.json entries must be unique and sorted by root and path");
  }
  const publicEntries = inventory.entries.filter(entry => entry.root === "public");
  if (inventory.total_bytes !== publicEntries.reduce((sum, entry) => sum + entry.bytes, 0)
    || inventory.total_items !== publicEntries.reduce((sum, entry) => sum + entry.items, 0)) {
    throw new Error("publication.json totals do not match its public entries");
  }
  const publicPaths = new Set(publicEntries.map(entry => entry.path));
  if (publicPaths.has(INVENTORY_FILENAME)) {
    throw new Error("publication.json cannot inventory itself");
  }
  const digestPaths = new Set(dates.map(date =>
    `${DIGEST_DIRECTORY}/${date.replaceAll("-", "/")}/${DIGEST_FILENAME}`,
  ));
  for (const entry of inventory.entries) {
    if (entry.items > 0 && (entry.root !== "public" || !digestPaths.has(entry.path))) {
      throw new Error("only published digest files can count items");
    }
  }
  if (dates.some(date => !publicPaths.has(
    `${DIGEST_DIRECTORY}/${date.replaceAll("-", "/")}/${DIGEST_FILENAME}`,
  ))) {
    throw new Error("every published day must name its digest.json");
  }
  return inventory;
}

async function readInventory(publicRoot: string): Promise<Inventory> {
  const bytes = await readFile(join(publicRoot, INVENTORY_FILENAME));
  return validateInventory(JSON.parse(bytes.toString("utf8")));
}

async function fileSize(publicRoot: string, relativePath: string): Promise<number | null> {
  try {
    const details = await stat(join(publicRoot, ...relativePath.split("/")));
    return details.isFile() ? details.size : null;
  } catch (error) {
    if (error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

/** Build a complete inventory for an independent fixture's explicit file lists. */
export async function writeNamedPublicationInventory(input: {
  publicRoot: string; stateRoot: string; publicFiles: readonly string[]; stateFiles: readonly string[];
}): Promise<Inventory> {
  const { publicRoot, stateRoot } = input;
  const dates: string[] = [];
  const groups = [
    { root: "public", directory: publicRoot, names: input.publicFiles },
    { root: "state", directory: stateRoot, names: input.stateFiles },
  ] as const;
  const entries: InventoryEntry[] = [];
  for (const { root, directory, names } of groups) {
    for (const path of [...new Set(names.map(name => NativeRelativePathSchema.parse(name)))]) {
      if (root === "public" && path === INVENTORY_FILENAME) throw new Error("publication.json cannot inventory itself");
      const bytes = await fileSize(directory, path);
      if (bytes === null) throw new Error(`Missing named ${root} file: ${path}`);
      let items = 0;
      if (root === "public" && path.startsWith(`${DIGEST_DIRECTORY}/`) && path.endsWith(`/${DIGEST_FILENAME}`)) {
        const day = DigestDaySchema.parse(JSON.parse(await readFile(join(directory, path), "utf8")));
        const date = validDate(day.date);
        if (path !== `${DIGEST_DIRECTORY}/${date.replaceAll("-", "/")}/${DIGEST_FILENAME}`) {
          throw new Error(`Named digest path does not match its UTC day: ${path}`);
        }
        dates.push(date);
        items = day.items.length;
      }
      entries.push({ root, path, bytes, items });
    }
  }
  const publicEntries = entries.filter(entry => entry.root === "public");
  const inventory = validateInventory({
    ...PublicationInventoryDefaults,
    entries: entries.sort(compareEntries),
    dates: dates.sort(compareText).reverse(),
    total_bytes: publicEntries.reduce((sum, entry) => sum + entry.bytes, 0),
    total_items: publicEntries.reduce((sum, entry) => sum + entry.items, 0),
  });
  await writeAtomically(join(publicRoot, INVENTORY_FILENAME), serializeInventory(inventory));
  return inventory;
}

// A day's picture is `<item id>.<suffix>` directly in its folder; the day's own payloads are not.
function isPictureBefore(path: string, day: string): boolean {
  const match = /^digest\/(\d{4})\/(\d{2})\/(\d{2})\/([^/]+)\.[^./]+$/.exec(path);
  return match !== null && `${match[1]}-${match[2]}-${match[3]}` < day && DigestItemIdSchema.safeParse(match[4]).success;
}

// Pictures filed before `retireBefore` leave the inventory, so the cleanup that deletes them never leaves a named file absent.
async function recordNamedFiles(
  publicRoot: string,
  paths: readonly string[],
  dates: readonly string[] = [],
  itemCounts: ReadonlyMap<string, number> = new Map(),
  retireBefore: string | null = null,
): Promise<Inventory> {
  const previous = await readInventory(publicRoot);
  const namedPaths = new Set(paths);
  if (itemCounts.size > 0 && [...itemCounts.keys()].some(path => !namedPaths.has(path))) {
    throw new Error("item counts must name files in this update");
  }
  const entries = new Map(
    (previous.entries ?? [])
      .filter(entry => entry.root === "public" && (retireBefore === null || !isPictureBefore(entry.path, retireBefore)))
      .map(entry => [entry.path, entry] as const),
  );
  const stateEntries = (previous.entries ?? []).filter(entry => entry.root === "state");
  for (const path of [...namedPaths].sort(compareText)) {
    const old = entries.get(path);
    entries.delete(path);
    const bytes = await fileSize(publicRoot, path);
    if (bytes === null) continue;
    const dayDigest = /^digest\/(\d{4})\/(\d{2})\/(\d{2})\/digest\.json$/.test(path);
    if (dayDigest && old === undefined && !itemCounts.has(path)) {
      throw new Error(`new digest entry ${path} requires its item count`);
    }
    entries.set(path, {
      root: "public",
      path,
      bytes,
      items: itemCounts.get(path) ?? old?.items ?? 0,
    });
  }
  const allEntries = [...entries.values(), ...stateEntries].sort(compareEntries);
  const dateSet = new Set(previous.dates);
  for (const date of dates) dateSet.add(validDate(date));
  const nextDates = [...dateSet].sort((left, right) => compareText(right, left));
  const next: Inventory = {
    ...previous,
    dates: nextDates,
    entries: allEntries,
    total_bytes: entries.size === 0
      ? 0
      : [...entries.values()].reduce((sum, entry) => sum + entry.bytes, 0),
    total_items: [...entries.values()].reduce((sum, entry) => sum + entry.items, 0),
  };
  const validated = validateInventory(next);
  if (JSON.stringify(validated) !== JSON.stringify(previous)) {
    await writeAtomically(join(publicRoot, INVENTORY_FILENAME), serializeInventory(validated));
  }
  return validated;
}

export function digestDayInventoryPaths(day: DigestDay): [string, string, ...string[]] {
  const prefix = `${DIGEST_DIRECTORY}/${validDate(day.date).replaceAll("-", "/")}`;
  return [
    `${prefix}/${DIGEST_FILENAME}`, `${prefix}/${RUN_FILENAME}`,
    ...day.items
      .filter(item => item.visual != null)
      .map(item => `${prefix}/${item.item_id}.json`),
  ];
}

/** Re-measure the files that one validated digest day is allowed to publish. */
export async function recordDigestDayInventory(
  publicRoot: string,
  rawDay: unknown,
): Promise<Inventory> {
  const day = DigestDaySchema.parse(rawDay);
  const paths = digestDayInventoryPaths(day);
  return recordNamedFiles(
    publicRoot,
    paths,
    [day.date],
    new Map([[paths[0], day.items.length]]),
    firstPictureDayKept(day.retention_window_months, day.date),
  );
}

/** Re-measure the named projections for one month without listing the public tree. */
export async function recordDigestMonthInventory(
  publicRoot: string,
  rawMonth: string,
): Promise<Inventory> {
  const month = validMonth(rawMonth);
  return recordNamedFiles(publicRoot, [
    `${INDEX_DIRECTORY}/${month}.json`,
    `${INDEX_DIRECTORY}/${month}.bin`,
    `${CONSOLE_DIRECTORY}/${BAND_FILENAME}`,
    SOURCE_HEALTH_FILENAME,
  ]);
}
