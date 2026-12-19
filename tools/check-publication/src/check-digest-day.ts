import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020, { type AnySchema, type ValidateFunction } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {
  ConsoleBandJsonSchema,
  DigestDayJsonSchema,
  DigestViewJsonSchema,
} from "@idhazh/common-contracts/schemas/digest-day";
import { DigestSearchIndexJsonSchema } from "@idhazh/common-contracts/schemas/digest-search-index";
import { ModelGuardrailsCanariesJsonSchema } from "@idhazh/common-contracts/schemas/model-guardrails-canaries";

type JsonRecord = Record<string, unknown>;
type DayInput = { date: string; path: string; raw: JsonRecord; payload: string };

const FRONTEND = "frontend";
const DIGEST_ROOT = join(FRONTEND, "public", "digest");
const CANARY_CONFIG = join("config", "model-guardrails-canaries.json");
const CONSOLE_BAND = join(FRONTEND, "public", "console", "band.json");
const ITEM_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$/;

const ajv = new Ajv2020({
  allErrors: true, strict: false, useDefaults: true, unicodeRegExp: false,
});
addFormats(ajv);
const validators = {
  day: ajv.compile(DigestDayJsonSchema as AnySchema),
  view: ajv.compile(DigestViewJsonSchema as AnySchema),
  band: ajv.compile(ConsoleBandJsonSchema as AnySchema),
  search: ajv.compile(DigestSearchIndexJsonSchema as AnySchema),
  canaries: ajv.compile(ModelGuardrailsCanariesJsonSchema as AnySchema),
};

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validationError(validate: ValidateFunction, value: unknown, label: string): string | null {
  if (validate(value)) return null;
  const detail = (validate.errors ?? [])
    .map((error) => `${error.instancePath || "/"} ${error.message ?? "is invalid"}`)
    .join("; ");
  return `${label} fails its schema: ${detail}`;
}

function parseJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

function dayPath(root: string, date: string): string {
  const [year, month, day] = date.split("-");
  return join(root, DIGEST_ROOT, year!, month!, day!, "digest.json");
}

function recordDayInput(date: string, path: string, raw: unknown, payload: string): DayInput {
  if (!isRecord(raw)) throw new Error(`${date} is not a JSON object`);
  return { date, path, raw, payload };
}

function sanitizedDay(raw: JsonRecord): { value: JsonRecord; itemFields: Set<string>[] } {
  const value = structuredClone(raw);
  const items = value.items;
  if (!Array.isArray(items)) return { value, itemFields: [] };
  const itemFields: Set<string>[] = [];
  for (const candidate of items) {
    if (!isRecord(candidate)) continue;
    delete candidate.key_points;
    itemFields.push(new Set(Object.keys(candidate)));
    if (isRecord(candidate.visual)) {
      delete candidate.visual.path;
      if (candidate.visual.kind === undefined || candidate.visual.kind === null) {
        candidate.visual.kind = "chart";
      }
    }
  }
  return { value, itemFields };
}

function values(value: unknown, label: string): JsonRecord[] {
  if (!Array.isArray(value) || value.some((entry) => !isRecord(entry))) {
    throw new Error(`${label} must be a list of objects`);
  }
  return value;
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string") throw new Error(`${label} must be a string`);
  return value;
}

function integer(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new Error(`${label} must be an integer`);
  }
  return value;
}

function unique(values: readonly unknown[]): boolean {
  return new Set(values).size === values.length;
}

function utcDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function checkLabels(fields: Set<string>, item: JsonRecord, label: string): boolean {
  const hasSection = fields.has("section_id");
  const hasTags = fields.has("tags");
  const legacy = ["vertical", "desk", "secondary_desk", "lenses"].some((key) => fields.has(key));
  if ((hasSection || hasTags) && (!hasSection || !hasTags || legacy)) {
    throw new Error(`${label} current labels require section_id and tags without legacy labels`);
  }
  if (hasSection) {
    const tags = item.tags;
    if (!Array.isArray(tags) || !unique(tags)) throw new Error(`${label} tags must not repeat a slug`);
    return true;
  }
  const vertical = item.vertical;
  const itemId = string(item.item_id, `${label}.item_id`);
  if (typeof vertical !== "string" || !itemId.startsWith(`${vertical}-`)) {
    throw new Error(`${label} item_id must be addressed <vertical>-<NN>`);
  }
  return false;
}

function checkDayInvariants(value: JsonRecord, itemFields: Set<string>[]): void {
  const date = string(value.date, "date");
  const runs = values(value.runs, "runs");
  const items = values(value.items, "items");
  const leads = values(value.leads, "leads");
  const runOrdinals = runs.map((run) => integer(run.n, "runs.n"));
  const itemIds = items.map((item) => string(item.item_id, "items.item_id"));
  if (!unique(itemIds)) throw new Error("item ids must be distinct within a day");

  const introduced = items.map((item) => integer(item.introduced_by_run, "items.introduced_by_run"));
  if (introduced.some((run, index) => index > 0 && run < introduced[index - 1]!)) {
    throw new Error("a later run appends; it never reorders what a reader already read");
  }
  const recorded = new Set(runOrdinals);
  if (recorded.size !== runs.length) throw new Error("two runs cannot share an ordinal");
  if (introduced.some((run) => !recorded.has(run))) {
    throw new Error("an item cannot be introduced by a run that is not recorded");
  }
  const revised = items
    .map((item) => item.updated_by_run)
    .filter((run): run is number => typeof run === "number");
  if (revised.some((run) => !recorded.has(run))) {
    throw new Error("an item cannot be revised by a run that is not recorded");
  }
  for (const run of runs) {
    const count = introduced.filter((ordinal) => ordinal === run.n).length;
    if (count !== run.items_added) throw new Error(`run ${run.n} items_added disagrees with its items`);
  }

  const memberships = new Map<string, number>();
  const deskMemberships = new Map<string, number>();
  const currentLabels = new Set<string>();
  for (const [index, item] of items.entries()) {
    const fields = itemFields[index] ?? new Set(Object.keys(item));
    const current = checkLabels(fields, item, `item ${item.item_id}`);
    if (current) currentLabels.add(string(item.item_id, "items.item_id"));
    const vertical = item.vertical;
    if (!current && typeof vertical === "string") {
      memberships.set(vertical, (memberships.get(vertical) ?? 0) + 1);
      const desk = typeof item.desk === "string" ? item.desk : vertical;
      deskMemberships.set(desk, (deskMemberships.get(desk) ?? 0) + 1);
    }
    const baseDesk = typeof item.desk === "string" ? item.desk : vertical;
    if (item.secondary_desk !== null && item.secondary_desk !== undefined && item.secondary_desk === baseDesk) {
      throw new Error("secondary_desk repeats the desk the day filed the story under");
    }
    if ((item.updated_at === null) !== (item.updated_by_run === null)) {
      throw new Error("a revision carries both updated_at and updated_by_run");
    }
    if (typeof item.updated_by_run === "number" && item.updated_by_run < integer(item.introduced_by_run, "introduced_by_run")) {
      throw new Error("a revision cannot precede the run that introduced the item");
    }
    if (item.time_source !== null && item.time_source !== undefined) {
      const namesClock = item.time_source !== "unknown";
      if (namesClock !== (item.published_at !== null && item.published_at !== undefined)) {
        throw new Error("time_source names a clock exactly when published_at carries a time");
      }
    }
    if (item.same_story_as === item.item_id) throw new Error("an item cannot be the same story as itself");
    if (item.same_story_as !== null && item.same_story_as !== undefined && item.also_covered_by === null) {
      throw new Error("an item the view collapses knows how many sources covered it");
    }
    const earlier = values(item.also_ran_earlier, `item ${item.item_id}.also_ran_earlier`);
    const earlierIds = earlier.map((entry) => entry.item_id);
    if (earlierIds.includes(item.item_id)) throw new Error("an item cannot have run earlier as itself");
    if (!unique(earlierIds)) throw new Error("an earlier telling is named once");
    for (const entry of earlier) {
      if (string(entry.date, "also_ran_earlier.date") >= date) {
        throw new Error(`item ${item.item_id} names a telling that is not on an earlier day`);
      }
    }
    const visual = item.visual;
    if (isRecord(visual) && visual.data_path !== null && visual.data_path !== undefined && visual.state !== "rendered") {
      throw new Error("a data path is present only on a visual that rendered");
    }
  }

  const verticals = value.verticals;
  const keptItems = new Set(items.filter((item) => item.same_story_as === null || item.same_story_as === undefined).map((item) => item.item_id));
  for (const item of items) {
    if (item.same_story_as !== null && item.same_story_as !== undefined && !keptItems.has(item.same_story_as)) {
      throw new Error(`item ${item.item_id} collapses onto a story this day does not keep`);
    }
  }
  if (Array.isArray(verticals)) {
    const byId = new Map<string, JsonRecord>();
    for (const vertical of values(verticals, "verticals")) {
      const id = string(vertical.id, "verticals.id");
      if (byId.has(id)) throw new Error("vertical ids must be distinct");
      byId.set(id, vertical);
    }
    for (const item of items) {
      const fields = itemFields[items.indexOf(item)] ?? new Set(Object.keys(item));
      if (fields.has("section_id")) continue;
      const vertical = string(item.vertical, `item ${item.item_id}.vertical`);
      if (!byId.has(vertical)) throw new Error(`item ${item.item_id} names an unlisted vertical`);
      for (const name of [item.desk, item.secondary_desk]) {
        if (typeof name === "string" && !byId.has(name)) throw new Error(`item ${item.item_id} names an unlisted desk`);
      }
    }
    for (const [id, vertical] of byId) {
      if (integer(vertical.count, `vertical ${id}.count`) !== (memberships.get(id) ?? 0)) {
        throw new Error(`vertical ${id} count disagrees with its items`);
      }
      if (vertical.desk_count !== null && vertical.desk_count !== undefined) {
        const drawn = deskMemberships.get(id) ?? 0;
        if (integer(vertical.desk_count, `vertical ${id}.desk_count`) !== drawn) {
          throw new Error(`desk ${id} desk_count disagrees with its items`);
        }
      }
    }
  }

  if (value.items_failed !== null && value.items_failed !== undefined) {
    const failed = integer(value.items_failed, "items_failed");
    if (value.partial !== (failed > 0)) throw new Error("partial is exactly whether anything failed");
    if (items.length + failed > integer(value.items_planned, "items_planned")) {
      throw new Error("published plus failed cannot exceed planned");
    }
    if (items.length === 0 && integer(value.items_planned, "items_planned") > 0
      && (value.items_failed === null || value.items_failed === undefined || value.items_failed === 0)) {
      throw new Error("planned stories have neither published nor failed");
    }
  }
  if (
    integer(value.items_planned, "items_planned") > 0
    && items.length === 0
    && (value.items_failed === null || value.items_failed === undefined || value.items_failed === 0)
  ) {
    throw new Error("planned stories have neither published nor failed");
  }

  const leadIds = leads.map((lead) => string(lead.item_id, "leads.item_id"));
  if (!unique(leadIds)) throw new Error("one story may lead only once");
  const held = new Set(itemIds);
  for (const itemId of leadIds) {
    if (!held.has(itemId)) throw new Error(`lead ${itemId} names a story this day does not hold`);
  }

  const introducedIds = new Set(items.filter((item) => item.same_story_as === null || item.same_story_as === undefined).map((item) => item.item_id));
  for (const item of items) {
    if (item.same_story_as !== null && item.same_story_as !== undefined && !introducedIds.has(item.same_story_as)) {
      throw new Error(`item ${item.item_id} collapses onto an item the day does not keep`);
    }
  }
}

function checkViewInvariants(value: JsonRecord, itemFields: Set<string>[]): void {
  const items = values(value.items, "projected items");
  const itemIds = items.map((item) => string(item.item_id, "projected item_id"));
  if (!unique(itemIds)) throw new Error("projected item ids must be distinct");
  const introduced = items.map((item) => integer(item.introduced_by_run, "projected introduced_by_run"));
  if (introduced.some((run, index) => index > 0 && run < introduced[index - 1]!)) {
    throw new Error("projected items are not in published order");
  }
  for (const [index, item] of items.entries()) {
    const fields = itemFields[index] ?? new Set(Object.keys(item));
    checkLabels(fields, item, `projected item ${item.item_id}`);
    if (item.time_source !== null && item.time_source !== undefined) {
      if ((item.time_source !== "unknown") !== (item.published_at !== null && item.published_at !== undefined)) {
        throw new Error("projected time_source does not agree with published_at");
      }
    }
  }
  if (value.partial !== null && value.partial !== undefined && value.items_failed !== null && value.items_failed !== undefined) {
    if (value.partial !== (integer(value.items_failed, "items_failed") > 0)) {
      throw new Error("projected partial is exactly whether anything failed");
    }
  }
  if (value.items_planned !== null && value.items_planned !== undefined && value.items_failed !== null && value.items_failed !== undefined) {
    if (items.length + integer(value.items_failed, "items_failed") > integer(value.items_planned, "items_planned")) {
      throw new Error("projected published plus failed exceeds planned");
    }
  }
  if (value.sections !== null && value.sections !== undefined) {
    const counts = new Map<string, number>();
    for (const section of values(value.sections, "sections")) {
      const id = string(section.id, "sections.id");
      counts.set(id, integer(section.count, "sections.count"));
    }
    const expected = new Map<string, number>();
    for (const [index, item] of items.entries()) {
      const fields = itemFields[index] ?? new Set(Object.keys(item));
      const membership = fields.has("section_id")
        ? item.section_id
        : (typeof item.desk === "string" ? item.desk : item.vertical);
      if (typeof membership === "string") expected.set(membership, (expected.get(membership) ?? 0) + 1);
    }
    if (counts.size !== values(value.sections, "sections").length || counts.size !== expected.size
      || [...expected].some(([id, count]) => counts.get(id) !== count)) {
      throw new Error("sections disagree with published item memberships");
    }
  }
  if (value.leads !== null && value.leads !== undefined) {
    const leads = values(value.leads, "leads").map((lead) => string(lead.item_id, "leads.item_id"));
    if (!unique(leads) || leads.some((id) => !itemIds.includes(id))) {
      throw new Error("projected leads must name distinct published items");
    }
  }
  if (Array.isArray(value.verticals)) {
    const byId = new Map<string, JsonRecord>();
    for (const vertical of values(value.verticals, "projected verticals")) {
      const id = string(vertical.id, "vertical.id");
      if (byId.has(id)) throw new Error("projected vertical ids must be distinct");
      byId.set(id, vertical);
    }
    const verticalCounts = new Map<string, number>();
    const deskCounts = new Map<string, number>();
    for (const item of items) {
      if (typeof item.vertical !== "string") continue;
      verticalCounts.set(item.vertical, (verticalCounts.get(item.vertical) ?? 0) + 1);
      const desk = typeof item.desk === "string" ? item.desk : item.vertical;
      deskCounts.set(desk, (deskCounts.get(desk) ?? 0) + 1);
    }
    for (const [id, vertical] of byId) {
      if (verticalCounts.get(id) !== vertical.count) throw new Error(`projected vertical ${id} count disagrees`);
      if (vertical.desk_count !== null && vertical.desk_count !== undefined && deskCounts.get(id) !== vertical.desk_count) {
        throw new Error(`projected desk ${id} count disagrees`);
      }
    }
    for (const id of [...verticalCounts.keys(), ...deskCounts.keys()]) {
      if (!byId.has(id)) throw new Error(`projected items name unlisted vertical or desk ${id}`);
    }
  }
}

function checkDayPayload(raw: JsonRecord, date: string): { normalized: JsonRecord; error: string | null } {
  const prepared = sanitizedDay(raw);
  const error = validationError(validators.day, prepared.value, "digest-day.schema.json");
  if (error !== null) return { normalized: prepared.value, error };
  try {
    checkDayInvariants(prepared.value, prepared.itemFields);
    return { normalized: prepared.value, error: null };
  } catch (cause) {
    return { normalized: prepared.value, error: `${date} fails digest-day validation: ${String(cause)}` };
  }
}

function checkProjection(root: string, day: DayInput, currentLabels: boolean): string | null {
  const result = spawnSync(
    "bun",
    ["run", "--no-install", "scripts/stage-publication.mjs", "--project-day"],
    { cwd: join(root, FRONTEND), encoding: "utf8", input: day.payload, maxBuffer: 8 * 1024 * 1024 },
  );
  if (result.error) {
    throw new Error(`projector could not start for ${day.date}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    if (result.stderr.includes("PROJECTION_REFUSED:")) {
      return `${day.date} cannot be projected for serving: ${result.stderr.trim()}`;
    }
    throw new Error(
      `projector wiring failed for ${day.date} with status ${String(result.status)}: ${result.stderr || result.stdout}`,
    );
  }
  let projected: unknown;
  try {
    projected = JSON.parse(result.stdout) as unknown;
  } catch (cause) {
    throw new Error(`projector returned invalid JSON for ${day.date}: ${String(cause)}`);
  }
  if (!isRecord(projected)) return `${day.date} projector returned a non-object`;
  const viewError = validationError(validators.view, projected, "digest-view.schema.json");
  if (viewError !== null) return `${day.date} ${viewError}`;
  const itemFields = Array.isArray(projected.items)
    ? projected.items.map((item) => isRecord(item) ? new Set(Object.keys(item)) : new Set<string>())
    : [];
  try {
    checkViewInvariants(projected, itemFields);
    if (currentLabels && !Array.isArray(projected.sections)) {
      throw new Error("the served day did not project section memberships");
    }
  } catch (cause) {
    return `${day.date} cannot be projected for serving: ${String(cause)}`;
  }
  return null;
}

function checkPictures(root: string, day: JsonRecord, date: string): string[] {
  const publicRoot = join(root, FRONTEND, "public");
  const [year, month, dayNumber] = date.split("-");
  const dayDirectory = join(publicRoot, "digest", year!, month!, dayNumber!);
  const items = values(day.items, "items");
  const declared: string[] = [];
  const faults: string[] = [];
  for (const item of items) {
    const visual = item.visual;
    if (!isRecord(visual) || visual.data_path === null || visual.data_path === undefined) continue;
    const itemId = string(item.item_id, "items.item_id");
    const expected = `digest/${year}/${month}/${dayNumber}/${itemId}.json`;
    const path = string(visual.data_path, `item ${itemId}.visual.data_path`);
    declared.push(path);
    if (path !== expected) {
      faults.push(`${date} visual path for ${itemId} does not match its recomputed item address`);
      continue;
    }
    const target = join(publicRoot, "digest", year!, month!, dayNumber!, `${itemId}.json`);
    try {
      if (!lstatSync(target).isFile()) faults.push(`${date} names a picture file that is not a regular file: ${expected}`);
    } catch {
      faults.push(`${date} names a picture file that is not there: ${expected}`);
    }
  }
  if (!unique(declared)) faults.push(`${date} names one picture on two stories`);
  let assets: string[] = [];
  try {
    assets = readdirSync(dayDirectory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && ITEM_ID_PATTERN.test(entry.name.slice(0, -5)) && entry.name.endsWith(".json"))
      .map((entry) => `digest/${year}/${month}/${dayNumber}/${entry.name}`);
  } catch {
    return faults;
  }
  const expectedAssets = new Set(declared);
  const orphans = assets.filter((path) => !expectedAssets.has(path)).sort();
  if (orphans.length > 0) faults.push(`${date} carries picture files no story names: ${orphans.join(", ")}`);
  return faults;
}

function checkSearchIndex(root: string, month: string): string | null {
  const path = join(root, FRONTEND, "public", "assist", "index", `${month}.json`);
  if (!existsSync(path)) return null;
  let payload: unknown;
  try {
    payload = parseJson(path);
  } catch (cause) {
    return `${month} search index is unreadable: ${String(cause)}`;
  }
  if (!isRecord(payload)) return `${month} search index is not an object`;
  const error = validationError(validators.search, payload, "search-index.schema.json");
  if (error !== null) return `${month} ${error}`;
  try {
    if (payload.month !== month) throw new Error(`index names month ${String(payload.month)}`);
    const entries = values(payload.entries, "search index entries");
    const dates = entries.map((entry) => string(entry.date, "entry.date"));
    if (dates.some((date) => !date.startsWith(`${month}-`))) {
      throw new Error(`an entry is outside month ${month}`);
    }
    if (dates.some((date, index) => index > 0 && date < dates[index - 1]!)) {
      throw new Error("entries are not in published order");
    }
    if (!unique(entries.map((entry) => `${entry.date}/${entry.item_id}`))) {
      throw new Error("an item appears at most once on a date");
    }
    let offset = 0;
    for (const entry of entries) {
      if (entry.vector === null || entry.vector === undefined) continue;
      if (entry.vector !== offset) throw new Error(`vector offset for ${entry.item_id} is not dense`);
      offset += integer(payload.dimensions, "search index dimensions");
    }
    const vectorPath = join(root, FRONTEND, "public", "assist", "index", `${month}.bin`);
    const vectorStat = lstatSync(vectorPath);
    if (!vectorStat.isFile() || vectorStat.isSymbolicLink()) {
      throw new Error(`${month} vector payload is not a regular file`);
    }
    if (vectorStat.size !== offset) {
      throw new Error(`${month} vector payload has ${vectorStat.size} bytes; expected ${offset}`);
    }
  } catch (cause) {
    return `${month} search index fails validation: ${String(cause)}`;
  }
  return null;
}

function checkConsoleBand(root: string): string[] {
  const path = join(root, CONSOLE_BAND);
  const directory = join(root, FRONTEND, "public", "console");
  if (!existsSync(path)) {
    return existsSync(directory) ? [`${CONSOLE_BAND.replaceAll("\\", "/")} is missing`] : [];
  }
  let payload: unknown;
  try {
    payload = parseJson(path);
  } catch (cause) {
    return [`console band is unreadable: ${String(cause)}`];
  }
  if (!isRecord(payload)) return ["console band is not an object"];
  delete payload.months;
  const error = validationError(validators.band, payload, "console-band.schema.json");
  if (error !== null) return [error];
  const routes = values(payload.routes, "console routes");
  const worst = payload.worst;
  if (isRecord(worst) && !routes.some((route) => route.id === worst.id)) {
    return ["console band worst route is not on the strip"];
  }
  return [];
}

function checkCanaries(root: string): string[] {
  const path = join(root, CANARY_CONFIG);
  if (!existsSync(path)) return [];
  let payload: unknown;
  try {
    payload = parseJson(path);
  } catch (cause) {
    return [`${CANARY_CONFIG} is unreadable: ${String(cause)}`];
  }
  const error = validationError(validators.canaries, payload, "model-guardrails-canaries.schema.json");
  if (error !== null) return [`${CANARY_CONFIG} ${error}`];
  if (!isRecord(payload) || !Array.isArray(payload.canaries)) return [`${CANARY_CONFIG} has no canary list`];
  const entries = payload.canaries.filter(isRecord);
  const ids = entries.map((entry) => entry.id).filter((id): id is string => typeof id === "string");
  const fixtures = entries.map((entry) => entry.fixture_name)
    .filter((name): name is string => typeof name === "string");
  const categories = new Set(entries.map((entry) => entry.category));
  if (
    ids.length !== entries.length
    || !unique(ids)
    || !unique(fixtures)
    || !categories.has("injection")
    || !categories.has("chrome")
  ) {
    return [`${CANARY_CONFIG} has duplicate or incomplete canaries`];
  }
  return ids;
}

export async function checkDigestDays(repoRoot: string, dates: readonly string[]): Promise<string[]> {
  const root = resolve(repoRoot);
  const faults: string[] = [];
  if (dates.length === 0) return ["name at least one UTC day with --day"];
  const canaryResult = checkCanaries(root);
  const canaryFaults = canaryResult.filter((value) => value.startsWith("config/"));
  faults.push(...canaryFaults);
  const canaryIds = new Set(canaryResult.filter((value) => !value.startsWith("config/")));
  const days: DayInput[] = [];
  for (const date of [...new Set(dates)]) {
    if (!utcDate(date)) {
      faults.push(`${date} is not a UTC date in YYYY-MM-DD form`);
      continue;
    }
    const path = dayPath(root, date);
    let payload: string;
    try {
      payload = readFileSync(path, "utf8");
    } catch {
      faults.push(`${date} is not committed at ${path.replaceAll("\\", "/")}`);
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(payload) as unknown;
    } catch (cause) {
      faults.push(`${date} is not JSON: ${String(cause)}`);
      continue;
    }
    try {
      days.push(recordDayInput(date, path, raw, payload));
    } catch (cause) {
      faults.push(String(cause));
    }
  }
  if (days.length === 0 && faults.length === 0) return ["no named digest days were checked"];

  for (const day of days) {
    if (day.raw.date !== day.date) faults.push(`${day.date} digest date does not match its path`);
    const checked = checkDayPayload(day.raw, day.date);
    if (checked.error !== null) faults.push(checked.error);
    if (checked.error === null) {
      const currentLabels = values(checked.normalized.items, "items")
        .some((_, index) => {
          const fields = sanitizedDay(day.raw).itemFields[index] ?? new Set<string>();
          return fields.has("section_id") || fields.has("tags");
        });
      for (const item of values(checked.normalized.items, "items")) {
        if (typeof item.item_id === "string" && canaryIds.has(item.item_id)) {
          faults.push(`${day.date} published quarantined canary item_id ${item.item_id}`);
        }
      }
      faults.push(...checkPictures(root, checked.normalized, day.date));
      const projectionFault = checkProjection(root, day, currentLabels);
      if (projectionFault !== null) faults.push(projectionFault);
      const month = day.date.slice(0, 7);
      const searchFault = checkSearchIndex(root, month);
      if (searchFault !== null) faults.push(searchFault);
    } else {
      const projectionFault = checkProjection(root, day, false);
      if (projectionFault !== null) faults.push(projectionFault);
    }
  }
  faults.push(...checkConsoleBand(root));
  return faults;
}

export function parseDigestDayArguments(args: readonly string[]): string[] {
  const dates: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== "--day" || args[index + 1] === undefined) {
      throw new Error("expected one or more --day YYYY-MM-DD arguments");
    }
    dates.push(args[index + 1]!);
    index += 1;
  }
  return dates;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const dates = parseDigestDayArguments(process.argv.slice(2));
    const faults = await checkDigestDays(process.cwd(), dates);
    for (const fault of faults) console.error(`check-publication ${fault}`);
    if (faults.length > 0) process.exitCode = 1;
    else console.log(`check-publication: ${new Set(dates).size} named day(s) pass every gate`);
  } catch (cause) {
    console.error(`check-publication wiring failure: ${String(cause)}`);
    process.exitCode = 2;
  }
}
