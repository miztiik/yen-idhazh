/** Which named state files can a site build read from one confirmed publication? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { COMPACT_INDEX_VERSION, CompactIndexSchema, compactPeriods, PeriodSchema } from "@idhazh/common-contracts";
import type { CompactIndex } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import {
  publicationDayWindow, publicationPeriodDays, shiftPublicationDay,
} from "@idhazh/common-contracts/utc-publication-window";
import { buildCompactPath, toRelativePath } from "../../../packages/ledger-file-writer/src/ledger-paths";
import { validateInventory } from "../../../backend/digest-publication/src/record-digest-inventory";
import { checkNamedCount } from "./publisher-base-git";
import type { PublisherBaseLimits } from "./publisher-base-git";
import { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import type { PublisherNamedFile } from "./publisher-base-snapshot";
import { readPublisherExecutionConfig } from "./prepare-publisher-execution-config";
import type { PublisherExecutionConfig } from "./prepare-publisher-execution-config";

const INVENTORY = "frontend/public/publication.json";
const LEDGERS = "config/ledgers.json";
const APPEARANCE = "config/appearance.json";
const APP = "config/idhazh.json";
const prerenderLedgers = new Set(["feed-health-state", "item-health", "summary-quality-evals", "visual-design-attempts"]);
const AnchorSchema = z.enum(["right", "centre"]);
const AppearanceSchema = z.looseObject({
  console: z.looseObject({ window_presets: z.array(z.int().positive()).min(1), today_anchor: AnchorSchema.optional() }),
});
const AppSchema = z.looseObject({
  console: z.looseObject({ today_anchor: AnchorSchema.optional() }).optional(),
});
const SiteIndexSchema = z.preprocess(value => {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.hasOwn(value, "version")) return value;
  return { ...value, version: COMPACT_INDEX_VERSION };
}, CompactIndexSchema);

function readJson(file: PublisherNamedFile | null | undefined, path: string): unknown {
  if (!file) throw new Error(`Confirmed publication is missing ${path}`);
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(file.bytes));
}

function newestDay(indexes: readonly CompactIndex[]): string | null {
  let latest: string | null = null;
  for (const index of indexes) {
    const last = compactPeriods(index).at(-1);
    if (!last) continue;
    const { end } = publicationPeriodDays(index.period, last.covers);
    if (latest === null || end > latest) latest = end;
  }
  return latest;
}

function intersects(period: { start: string; end: string }, window: { start: string; end: string } | null) {
  return window !== null && period.start <= window.end && period.end >= window.start;
}

export async function resolveSiteStateInputsAtBase(input: {
  snapshot: PublisherBaseSnapshot;
  limits: PublisherBaseLimits;
  candidate?: { inventory: ReturnType<typeof validateInventory>; execution?: PublisherExecutionConfig };
}): Promise<string[]> {
  const { snapshot, limits, candidate } = input;
  const baseConfig = candidate?.execution === undefined
    ? await snapshot.readNamed(candidate ? [LEDGERS, APPEARANCE, APP] : [INVENTORY, LEDGERS, APPEARANCE, APP])
    : undefined;
  const inventory = candidate?.inventory ?? validateInventory(readJson(baseConfig?.get(INVENTORY), INVENTORY));
  const execution = candidate?.execution === undefined
    ? undefined : readPublisherExecutionConfig({ snapshot, config: candidate.execution });
  const configValue = async (path: typeof LEDGERS | typeof APPEARANCE | typeof APP): Promise<unknown> =>
    execution === undefined
      ? readJson(baseConfig?.get(path), path)
      : JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readFile(join(execution.root, ...path.split("/")))));
  const [registry, appearanceValue, appValue] = await Promise.all([configValue(LEDGERS), configValue(APPEARANCE), configValue(APP)]);
  const catalog = parseLedgerCatalog(registry);
  const appearance = AppearanceSchema.parse(appearanceValue).console;
  const app = AppSchema.parse(appValue);
  const span = appearance.window_presets.reduce((widest, value) => Math.max(widest, value), 0);
  if (span > limits.maxFiles) throw new Error("Published-site window exceeds the named file limit");
  const today = inventory.dates[0] ?? new Date().toISOString().slice(0, 10);
  const prerender = publicationDayWindow(today, span, appearance.today_anchor ?? app.console?.today_anchor ?? "right");

  for (const ledger of prerenderLedgers) {
    if (catalog.require(ledger).grain !== "raw-and-compact") throw new Error(`Invalid published-site ledger: ${ledger}`);
  }
  const ledgers = catalog.entries.filter(entry => entry.publish_to_data_explorer || prerenderLedgers.has(entry.name));
  const requests = ledgers.flatMap(ledger => PeriodSchema.options.map(period => ({
    ledger, period, path: `state/compact/${ledger.prefix}/index/${period}.json`,
  })));
  const files = await snapshot.readNamed(requests.map(request => request.path));
  const inputs = new Set<string>();
  const add = (path: string) => {
    inputs.add(path);
    if (inputs.size > limits.maxFiles) throw new Error("Named published-site inputs exceed their limit");
  };
  for (const ledger of ledgers) {
    const current = requests.filter(request => request.ledger === ledger);
    current.forEach(({ path }) => add(path));
    if (!current.some(({ path }) => files.get(path) != null)
      && !await snapshot.hasDirectory(`state/compact/${ledger.prefix}`)) continue;
    const indexes = current.map(({ period, path }) => {
      const index = SiteIndexSchema.parse(readJson(files.get(path), path));
      if (index.ledger !== ledger.name || index.period !== period) {
        throw new Error(`Publication index does not match ${path}`);
      }
      return index;
    });
    const newest = newestDay(indexes);
    const served = newest !== null && ledger.publish_to_data_explorer ? publicationDayWindow(newest, span, "right") : null;
    for (const index of indexes) {
      for (const entry of index.entries) {
        const period = publicationPeriodDays(index.period, entry.covers);
        if (!intersects(period, served) && !(prerenderLedgers.has(ledger.name) && intersects(period, prerender))) continue;
        add(toRelativePath(snapshot.repositoryRoot, buildCompactPath(
          join(snapshot.repositoryRoot, "state"), ledger.prefix.split("/"),
          { period: index.period, covers: entry.covers },
        )));
      }
    }
  }
  const metrics = catalog.require("day-metrics");
  if (metrics.grain !== "day") throw new Error("Published-site day metrics registration is invalid");
  for (let day = prerender.start; day <= prerender.end; day = shiftPublicationDay(day, 1)) {
    add(`state/${metrics.prefix}/${day.replaceAll("-", "/")}.json`);
  }
  const names = [...inputs].sort();
  checkNamedCount(names, limits);
  return names;
}

export async function resolvePublishedSiteStateInputs(
  input: Parameters<typeof PublisherBaseSnapshot.fromObservedMain>[0],
): Promise<string[]> {
  const snapshot = await PublisherBaseSnapshot.fromObservedMain(input);
  try {
    return await resolveSiteStateInputsAtBase({ snapshot, limits: input.limits });
  } finally {
    await snapshot.dispose();
  }
}
