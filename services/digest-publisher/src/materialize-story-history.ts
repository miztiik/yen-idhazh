/** Which exact-base files does one story-day request need in its private history? */
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { DateStampSchema, FileIdNameSchema, RelPathSchema } from "@idhazh/common-contracts";
import { acceptedStoryClusterDays, daysAscending } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { formatInstantMicros, hoursToMicros, instantMicros, UtcCutoff } from "../../cluster-stories/src/cluster-utc";
import {
  identifyClusterRecipe, loadClusterRecipe, loadClusterSettings, SETTINGS_FILE,
} from "../../cluster-stories/src/load-cluster-settings";
import { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import { readPublisherExecutionConfig } from "./prepare-publisher-execution-config";
import type { PublisherExecutionConfig } from "./prepare-publisher-execution-config";

const DAY_MS = 86_400_000;
const PERIODS = ["yearly", "monthly", "daily"] as const;
const Config = z.object({
  collect: z.object({ published_window_days: z.int().refine(value => value === -1 || value >= 1) }),
});
const Gardener = z.object({
  first_ledger_year: z.union([z.int().positive(), z.string().regex(/^\d{4}$/)]),
});

function utcDay(value: string): string {
  const parsed = DateStampSchema.parse(value);
  const time = Date.parse(`${parsed}T00:00:00Z`);
  if (!Number.isFinite(time) || parsed.startsWith("0000-")
    || new Date(time).toISOString().slice(0, 10) !== parsed) {
    throw new Error("Story history requires a real UTC day");
  }
  return parsed;
}

function offset(day: string, count: number): string {
  return utcDay(new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY_MS).toISOString().slice(0, 10));
}

function inside(root: string, path: string): boolean {
  const part = relative(root, path);
  return part !== "" && part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part);
}

export async function materializeStoryHistory(input: {
  snapshot: PublisherBaseSnapshot;
  config: PublisherExecutionConfig;
  date: string;
  now: string;
  preparedCutoff: string | null;
  publish: boolean;
}) {
  const date = utcDay(input.date);
  const now = UtcCutoff.parse(input.now);
  const nowMicros = instantMicros(now);
  const nowDay = formatInstantMicros(nowMicros).slice(0, 10);
  if (date > nowDay) throw new Error("Story history cannot use a future edition");
  const prepared = input.preparedCutoff === null ? null : UtcCutoff.parse(input.preparedCutoff);
  if (prepared !== null && (formatInstantMicros(instantMicros(prepared)).slice(0, 10) !== date
    || instantMicros(prepared) > nowMicros)) {
    throw new Error("Story history cutoff is outside its edition");
  }

  const scratch = await realpath(input.snapshot.scratchRoot);
  const repository = input.snapshot.repositoryRoot;
  const varRoot = await realpath(join(repository, "backend", "var"));
  if (dirname(scratch) !== varRoot || !inside(varRoot, scratch)) {
    throw new Error("Story history requires the publisher's private backend/var snapshot");
  }
  const configSource = readPublisherExecutionConfig(input);
  const configRoot = configSource.configRoot;
  const [config, settings] = await Promise.all([
    readFile(join(configRoot, "idhazh.json"), "utf8").then(text => Config.parse(JSON.parse(text))),
    loadClusterSettings(join(configSource.root, ...SETTINGS_FILE.split("/"))),
  ]);
  const recipe = await loadClusterRecipe(configSource.root, settings);
  const baseDir = join(scratch, "story-history");
  const baseDirRel = RelPathSchema.parse(relative(repository, baseDir).split(sep).join("/"));
  const requested = prepared === null ? nowMicros : instantMicros(prepared);
  const settle = input.publish && formatInstantMicros(requested).slice(0, 10) === date;
  let clusterDays: string[] = [];
  if (settle) {
    clusterDays = await acceptedStoryClusterDays(nowDay, configRoot);
  }
  const window = config.collect.published_window_days;
  let first: string;
  if (window === -1) {
    const gardener = Gardener.parse(JSON.parse(await readFile(
      join(configRoot, "gardener", "config", "idhazh_gardener.json"), "utf8",
    )));
    first = utcDay(`${String(gardener.first_ledger_year).padStart(4, "0")}-01-01`);
    if (first > date) throw new Error("First ledger year is after the story edition");
  } else {
    first = offset(date, -window);
  }
  const publishedDays = daysAscending(first, date);

  // Midnight is the earliest possible cutoff on this day, including after a
  // later accepted observation advances the service's actual cutoff.
  const floor = formatInstantMicros(instantMicros(`${date}T00:00:00Z`) - hoursToMicros(recipe.window_hours)).slice(0, 10);
  const earlier = recipe.window_hours > 0 ? daysAscending(floor, offset(date, -1)) : [];
  const copied = new Set<string>();
  const selected: string[] = [];
  async function copy(paths: readonly string[]) {
    const wanted = [...new Set(paths)].filter(path => !copied.has(path));
    if (!wanted.length) return;
    const files = await input.snapshot.readNamed(wanted);
    for (const [path, file] of files) {
      copied.add(path);
      if (file === null) continue;
      const destination = join(baseDir, ...path.split("/"));
      await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
      await writeFile(destination, file.bytes, { flag: "wx", mode: 0o600 });
      selected.push(path);
    }
  }
  async function ledger(ledger: "published" | "story-clusters", days: readonly string[]) {
    if (!days.length) return;
    const compact = `state/compact/${ledger}`;
    await copy(PERIODS.map(period => `${compact}/index/${period}.json`));
    const directories = new Map<string, Set<string>>();
    for (const day of days) {
      const [year, month, datePart] = day.split("-");
      for (const [directory, name] of [
        [`${compact}/yearly/${year}`, year!],
        [`${compact}/monthly/${year}`, month!],
        [`${compact}/daily/${year}/${month}`, datePart!],
      ] as const) {
        const names = directories.get(directory) ?? new Set<string>();
        names.add(`${name}.json`);
        names.add(`${name}.parquet`);
        directories.set(directory, names);
      }
    }
    const rawDirectories = days.map(day => `state/raw/${ledger}/${day.replaceAll("-", "/")}`);
    const byDirectory = await input.snapshot.listNamedDayEntries([...directories.keys(), ...rawDirectories]);
    const paths: string[] = [];
    for (const [directory, names] of directories) {
      for (const entry of byDirectory.get(directory)!) {
        if (!names.has(entry.path.slice(directory.length + 1))) continue;
        if (entry.mode !== "100644" || entry.type !== "blob") {
          throw new Error("Story compact evidence must be a regular file");
        }
        paths.push(entry.path);
      }
    }
    for (const directory of rawDirectories) {
      for (const entry of byDirectory.get(directory)!) {
        const name = entry.path.slice(directory.length + 1);
        if (entry.mode !== "100644" || entry.type !== "blob"
          || !(ledger === "published" && name === "index.json") && !FileIdNameSchema.safeParse(name).success) {
          throw new Error("Story raw evidence contains an invalid member");
        }
        paths.push(entry.path);
      }
    }
    await copy(paths);
  }

  await mkdir(baseDir, { mode: 0o700 });
  try {
    await copy(earlier.map(day => `frontend/public/digest/${day.replaceAll("-", "/")}/digest.json`));
    await ledger("story-clusters", clusterDays);
    await ledger("published", publishedDays);
    return {
      baseCommit: input.snapshot.baseCommit,
      baseDir: baseDirRel,
      publishedWindowDays: config.collect.published_window_days,
      windowHours: recipe.window_hours,
      recipeSha256: identifyClusterRecipe(recipe),
      date, now, preparedCutoff: prepared, publish: input.publish,
      selectedPaths: selected.sort(),
    };
  } catch (error) {
    await rm(baseDir, { recursive: true, force: true });
    throw error;
  }
}
