/** Which exact published files may a named vector repair replace? */
import { link, lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DigestDaySchema, type DigestDay } from "@idhazh/common-contracts/schemas/digest-day";
import { DigestItemIdSchema } from "@idhazh/common-contracts";
import { daysAscending } from "@idhazh/ledger-file-writer";
import {
  buildMonthSearchIndex, serializeMonthSearchIndex,
} from "../../../backend/digest-publication/src/build-month-search-index";
import {
  recordDigestDayInventory, recordDigestMonthInventory, validateInventory,
} from "../../../backend/digest-publication/src/record-digest-inventory";
import { namedPath } from "./publisher-base-git";
import type { PublisherBaseSnapshot, PublisherNamedFile, PublisherWrite } from "./publisher-base-snapshot";
import { writeBackfillEmbeddings } from "./write-backfill-embeddings";

const PUBLIC_ROOT = "frontend/public";
const INVENTORY_PATH = `${PUBLIC_ROOT}/publication.json`;
const BAND_PATH = `${PUBLIC_ROOT}/console/band.json`;
const SOURCE_HEALTH_PATH = `${PUBLIC_ROOT}/source-health.json`;

function dayDirectory(date: string): string {
  return `${PUBLIC_ROOT}/digest/${date.replaceAll("-", "/")}`;
}

function digestPath(date: string): string {
  return `${dayDirectory(date)}/digest.json`;
}

function monthDays(month: string): string[] {
  const last = new Date(`${month}-01T00:00:00Z`);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  return daysAscending(`${month}-01`, last.toISOString().slice(0, 10));
}

function readDay(file: PublisherNamedFile | null | undefined, date: string): DigestDay {
  if (!file) throw new Error(`Backfill digest is missing for ${date}`);
  const day = DigestDaySchema.parse(JSON.parse(file.bytes.toString("utf8")));
  if (day.date !== date) throw new Error(`Backfill digest contains another day: ${date}`);
  return day;
}

export async function readBackfillDays(snapshot: PublisherBaseSnapshot, dates: readonly string[]) {
  const base = await snapshot.readNamed([INVENTORY_PATH, ...dates.map(digestPath)]);
  const inventory = base.get(INVENTORY_PATH);
  if (!inventory) throw new Error("Backfill publication.json is missing");
  validateInventory(JSON.parse(inventory.bytes.toString("utf8")));
  return dates.map(date => readDay(base.get(digestPath(date)), date));
}

export async function draftBackfillWrites(
  snapshot: PublisherBaseSnapshot, days: readonly DigestDay[], modelId: string,
) {
  const repairs = new Map(days.map(day => [day.date, day]));
  const months = [...new Set(days.map(day => day.date.slice(0, 7)))].sort();
  const files = new Map<string, Buffer>();
  for (const month of months) {
    const dates = monthDays(month);
    const base = await snapshot.readNamed(dates.filter(date => !repairs.has(date)).map(digestPath));
    const projected = dates.flatMap(date => {
      const repaired = repairs.get(date);
      if (repaired !== undefined) return [repaired];
      const stored = base.get(digestPath(date));
      return stored == null ? [] : [readDay(stored, date)];
    });
    const { index, vectors } = buildMonthSearchIndex(month, projected.map(day => ({
      date: day.date, embeddings: day.embeddings,
      items: day.items.map(item => ({ item_id: item.item_id, title: item.title, vertical: item.vertical ?? null })),
    })), { model_id: modelId });
    files.set(`${PUBLIC_ROOT}/assist/index/${month}.json`, Buffer.from(serializeMonthSearchIndex(index)));
    files.set(`${PUBLIC_ROOT}/assist/index/${month}.bin`, Buffer.from(vectors));
  }
  const baseline = await snapshot.readNamed([...days.map(day => digestPath(day.date)), ...files.keys()]);
  for (const day of days) {
    const path = digestPath(day.date);
    const original = baseline.get(path);
    if (!original) throw new Error(`Backfill digest is missing for ${day.date}`);
    files.set(path, writeBackfillEmbeddings(original.bytes, day));
  }
  return { days, months, files, baseline };
}

type BackfillDraft = Awaited<ReturnType<typeof draftBackfillWrites>>;

export async function stageBackfillWrites(input: {
  snapshot: PublisherBaseSnapshot;
  dates: readonly string[];
  draft: BackfillDraft;
  signal: AbortSignal;
}) {
  const { snapshot, draft, dates, signal } = input;
  const pictures = await Promise.all(dates.map(async date => {
    const directory = dayDirectory(date);
    return (await snapshot.listDayEntries(directory)).flatMap(({ path }) => {
      const name = path.slice(directory.length + 1);
      return name.endsWith(".json") && DigestItemIdSchema.safeParse(name.slice(0, -5)).success ? [path] : [];
    });
  }));
  const inputs = new Set([INVENTORY_PATH, BAND_PATH, SOURCE_HEALTH_PATH, ...pictures.flat(),
    ...dates.flatMap(date => [digestPath(date), `${dayDirectory(date)}/run.json`])]);
  const base = await snapshot.readNamed([...new Set([...inputs, ...draft.files.keys()])]);
  const heldInventory = base.get(INVENTORY_PATH);
  if (!heldInventory) throw new Error("Backfill publication.json is missing");
  for (const [path, bytes] of draft.files) {
    const current = base.get(path);
    if (current?.baseline.oid !== draft.baseline.get(path)?.baseline.oid && !current?.bytes.equals(bytes)) {
      throw new Error(`Backfill target changed after the repair was prepared: ${path}`);
    }
  }
  const staged = new Set<string>();
  for (const path of new Set([...inputs, ...draft.files.keys()])) {
    signal.throwIfAborted();
    const bytes = draft.files.get(path) ?? base.get(path)?.bytes;
    if (bytes === undefined) continue;
    const target = join(snapshot.outputRoot, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes, { flag: "wx", signal });
    staged.add(path);
  }
  const publicRoot = join(snapshot.outputRoot, ...PUBLIC_ROOT.split("/"));
  for (const day of draft.days) await recordDigestDayInventory(publicRoot, day);
  for (const month of draft.months) await recordDigestMonthInventory(publicRoot, month);
  const inventoryBytes = await readFile(join(publicRoot, "publication.json"));
  const inventory = validateInventory(JSON.parse(inventoryBytes.toString("utf8")));
  const replace = [...draft.files.keys(), ...(draft.days.length === 0 ? [] : [INVENTORY_PATH])];
  const writes = replace.flatMap((path): PublisherWrite[] => {
    const bytes = path === INVENTORY_PATH ? inventoryBytes : draft.files.get(path)!;
    return base.get(path)?.bytes.equals(bytes) ? [] : [{ kind: "replace", path, sourcePath: path }];
  });
  return { publicRoot, inventory, staged, writes, permissions: { add: [], replace, delete: [] } };
}

/** Fill the private pre-commit site input with the inventory's unchanged checkout files. */
export async function stageBackfillBuildInputs(
  snapshot: PublisherBaseSnapshot,
  candidate: Awaited<ReturnType<typeof stageBackfillWrites>>,
  signal: AbortSignal,
): Promise<void> {
  for (const entry of candidate.inventory.entries ?? []) {
    signal.throwIfAborted();
    if (entry.root !== "public") continue;
    const path = namedPath(`${PUBLIC_ROOT}/${entry.path}`);
    if (candidate.staged.has(path)) continue;
    const parts = path.split("/");
    const target = join(snapshot.outputRoot, ...parts);
    const source = join(snapshot.repositoryRoot, ...parts);
    if (!(await lstat(source)).isFile() || await realpath(source) !== source) {
      throw new Error(`Backfill build input is not a plain checkout file: ${path}`);
    }
    await mkdir(dirname(target), { recursive: true });
    await link(source, target);
  }
}
