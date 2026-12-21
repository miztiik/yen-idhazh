import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONSOLE_BAND_VERSION, ConsoleBandSchema } from "../src/schemas/console-band.schema";

const readerUrl = new URL("../../../frontend/src/lib/console/band.ts", import.meta.url);

function fixture(): Record<string, any> {
  return JSON.parse(readFileSync(join(import.meta.dir, "../../../tests/fixtures/contracts/console-band/newest-day.json"), "utf8"));
}

test("retained bands migrate only months and supply historical defaults", () => {
  const band = fixture();
  delete band.version;
  delete band.settings_moved;
  delete band.checker_moved;
  delete band.covers_through;
  band.months = { retired: "any old value" };
  const snapshot = structuredClone(band);
  const parsed = ConsoleBandSchema.parse(band);
  expect(band).toEqual(snapshot);
  expect(parsed.version).toBe(CONSOLE_BAND_VERSION);
  expect(parsed.settings_moved).toBeNull();
  expect(parsed.checker_moved).toBeNull();
  expect(parsed.covers_through).toBeNull();
  expect("months" in parsed).toBe(false);
  expect(parsed.compaction_lag_days).toBe(2);
  expect(parsed.rows_uncompacted).toBe(303);
  expect(ConsoleBandSchema.safeParse({ ...band, extra: true }).success).toBe(false);
});

test("movement dates and input names retain their cross-field rules", () => {
  const band = fixture();
  const change = { date: "2026-09-17", inputs: ["prompt_sha256", "runtime_flags.-ctk"] };
  band.settings_moved = { compared_from: "2026-09-16", changes: [change] };
  band.checker_moved = { compared_from: "2026-09-16", changes: [{ date: "2026-09-17", score_moved: false }] };
  expect(ConsoleBandSchema.safeParse(band).success).toBe(true);
  for (const changes of [[change, change], [{ ...change, inputs: ["prompt_sha256", "prompt_sha256"] }], [{ ...change, inputs: [] }], [{ ...change, inputs: ["runtime_flags./path"] }]]) {
    expect(ConsoleBandSchema.safeParse({ ...band, settings_moved: { compared_from: "2026-09-16", changes } }).success).toBe(false);
  }
  for (const compared_from of [null, "2026-09-18"]) {
    expect(ConsoleBandSchema.safeParse({ ...band, checker_moved: { ...band.checker_moved, compared_from } }).success).toBe(false);
  }
});

test("route references, numeric types and sentence bounds are enforced", () => {
  const band = fixture();
  expect(ConsoleBandSchema.safeParse(band).success).toBe(true);
  expect(ConsoleBandSchema.safeParse({ ...band, worst: { ...band.worst, id: "data-explorer" } }).success).toBe(false);
  expect(ConsoleBandSchema.safeParse({ ...band, routes: [{ ...band.routes[0], href: "//host/" }] }).success).toBe(false);
  expect(ConsoleBandSchema.safeParse({ ...band, size: { ...band.size, bytes: "10" } }).success).toBe(false);
  expect(ConsoleBandSchema.safeParse({ ...band, size: { ...band.size, left_mb: -1 } }).success).toBe(true);
  expect(ConsoleBandSchema.safeParse({ ...band, verdict: { ...band.verdict, sentence: "x".repeat(241) } }).success).toBe(false);
  expect(ConsoleBandSchema.safeParse({ ...band, verdict: { ...band.verdict, sentence: "\u{1f4dd}".repeat(240) } }).success).toBe(true);
});

test("the console reader's field set matches the native band contract", async () => {
  const source = await Bun.file(readerUrl).text();
  const reader = source.slice(source.indexOf("export function readBand"));
  const fields = ConsoleBandSchema.out.shape;
  const unread = new Set(["version", "compaction_lag_days", "rows_uncompacted", "covers_through"]);
  expect(new Set([...reader.matchAll(/\braw\.(\w+)/g)].map(match => match[1])))
    .toEqual(new Set(Object.keys(fields).filter(key => !unread.has(key))));

  const settings = fields.settings_moved.unwrap().unwrap().shape;
  const checker = fields.checker_moved.unwrap().unwrap().shape;
  for (const [name, shape] of [
    ["SettingsMove", settings.changes.unwrap().element.shape],
    ["CheckerMove", checker.changes.unwrap().element.shape],
    ["BandSettingsMoved", settings],
    ["BandCheckerMoved", checker],
  ] as const) {
    const body = source.match(new RegExp(`export interface ${name} \\{([^}]+)\\}`))?.[1];
    if (body === undefined) throw new Error(`Missing console reader interface ${name}`);
    expect([...body.matchAll(/^\s*(\w+):/gm)].map(match => match[1]).sort()).toEqual(Object.keys(shape).sort());
  }
});

test("the console reader recognizes the native route and health vocabularies", async () => {
  const source = await Bun.file(readerUrl).text();
  const fields = ConsoleBandSchema.out.shape;
  for (const [name, values] of [
    ["ROUTE_IDS", fields.routes.unwrap().element.shape.id.options],
    ["HEALTHS", fields.verdict.shape.health.options],
  ] as const) {
    const body = source.match(new RegExp(`const ${name}: [^=]+ = \\[([^\\]]+)\\];`))?.[1];
    if (body === undefined) throw new Error(`Missing console reader vocabulary ${name}`);
    expect([...body.matchAll(/'([a-z-]+)'/g)].map(match => match[1])).toEqual(values);
  }
});
