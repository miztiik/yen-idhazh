/** Does the native VisualData reader retain published files and refuse broken drawings? */
import { expect, test } from "bun:test";
import {
  OPTIONAL_EMPHASIS_VERSION, VISUAL_DATA_VERSION, VISUAL_RENDERER_VERSION,
  VisualDataSchema, type VisualType,
} from "../src/schemas/visual-data.schema";
import { serializeVisualData } from "../src/serialize-visual-data";

async function fixture(name: string): Promise<Record<string, unknown>> {
  return Bun.file(new URL(`../../../tests/fixtures/contracts/visual-data/${name}`, import.meta.url)).json();
}

const retainedFixtures = [
  "bars-from-the-committed-plan.json",
  "dot-from-wind.json",
  "histogram-from-wind.json",
  "stacked-bar-from-whole.json",
  "pie-from-declared-whole.json",
  "line-from-wind.json",
  "line-multiple-series-from-wind.json",
  "slope-from-wind.json",
  "scatter-relationship.json",
  "bubble-relationship.json",
];

test("named published visuals parse without changing their current wire values", async () => {
  for (const name of retainedFixtures) {
    const raw = await fixture(name);
    const parsed = VisualDataSchema.parse(raw);
    expect(parsed.item_id).toBe(raw.item_id as string);
    expect(parsed.type).toBe(raw.type as VisualType);
    expect(parsed.renderer_version).toBe(raw.renderer_version as string);
    expect(VisualDataSchema.parse(parsed)).toEqual(parsed);
  }
});

test("absent contract defaults and the historical emphasis boundary remain readable", async () => {
  const raw = await fixture("bars-from-the-committed-plan.json");
  const parsed = VisualDataSchema.parse(raw);
  expect(parsed.axis_titles).toBeNull();
  expect(parsed.histogram_unit).toBeNull();
  expect(parsed.marks[0]!.label_source).toBeNull();
  const { version: _version, ...unstamped } = raw;
  void _version;
  expect(VisualDataSchema.parse(unstamped).version).toBe(VISUAL_DATA_VERSION);

  const chart = { ...raw, emphasized_mark_id: null, version: "2026-11-21" };
  expect(VisualDataSchema.parse(chart).emphasized_mark_id).toBeNull();
  expect(VisualDataSchema.safeParse({ ...chart, version: "2026-11-20" }).success).toBe(false);
  expect(VisualDataSchema.safeParse({
    ...chart, version: OPTIONAL_EMPHASIS_VERSION, renderer_version: "2026-09-13",
  }).success).toBe(false);
});

test("serialization omits null optional fields but retains model wording", async () => {
  const raw = await fixture("bars-from-the-committed-plan.json");
  const parsed = VisualDataSchema.parse(raw);
  const serialized = JSON.parse(serializeVisualData(parsed));
  expect(serialized).not.toHaveProperty("axis_titles");
  expect(serialized.marks[0]).not.toHaveProperty("label_source");
  const labelled = structuredClone(parsed);
  const mark = labelled.marks.find(entry => entry.text !== null)!;
  mark.label_source = "model";
  mark.element_id = null;
  expect(JSON.parse(serializeVisualData(labelled)).marks.find((entry: { label_source?: string }) =>
    entry.label_source === "model")).toBeDefined();
});

test("the strict wire shape and nested origin rules reject unknown or unsupported data", async () => {
  const raw = await fixture("bars-from-the-committed-plan.json");
  const extraKey = { ...raw, future_field: true };
  const wrongOrigin = structuredClone(raw);
  const wrongMark = (wrongOrigin.marks as Record<string, unknown>[])[0]!;
  wrongMark.element_id = null;
  expect(VisualDataSchema.safeParse(extraKey).success).toBe(false);
  expect(VisualDataSchema.safeParse(wrongOrigin).success).toBe(false);

  const unknownRenderer = { ...raw, renderer_version: VISUAL_RENDERER_VERSION + "-later" };
  expect(VisualDataSchema.safeParse(unknownRenderer).success).toBe(false);
});

test("encoding references are unique, complete and valid for each chart type", async () => {
  const raw = await fixture("bars-from-the-committed-plan.json");
  const duplicateChannel = structuredClone(raw);
  const duplicateEncoding = duplicateChannel.encoding as Record<string, string[]>;
  duplicateEncoding.quantity![0] = duplicateEncoding.category![0]!;

  const danglingMark = structuredClone(raw);
  const danglingEncoding = danglingMark.encoding as Record<string, string[]>;
  danglingEncoding.category![0] = "m99";

  const invalidTypeChannel = structuredClone(raw);
  (invalidTypeChannel.encoding as Record<string, string[]>).time!.push("m0");

  for (const invalid of [duplicateChannel, danglingMark, invalidTypeChannel]) {
    expect(VisualDataSchema.safeParse(invalid).success).toBe(false);
  }
});

test("chart-specific provenance and numeric invariants stay enforced", async () => {
  const stacked = await fixture("stacked-bar-from-whole.json");
  const reusedWhole = structuredClone(stacked);
  const wholeId = (reusedWhole.marks as Record<string, unknown>[])[0]!.element_id;
  (reusedWhole.marks as Record<string, unknown>[])[1]!.element_id = wholeId;
  const missingStackedWhole = structuredClone(stacked);
  (missingStackedWhole.encoding as Record<string, string[]>).category = [];

  const histogram = await fixture("histogram-from-wind.json");
  const emptyBin = structuredClone(histogram);
  const binMarkId = (emptyBin.encoding as Record<string, string[]>).bins![0]!;
  const binMark = (emptyBin.marks as Record<string, unknown>[]).find(mark => mark.mark_id === binMarkId)!;
  binMark.value = "0";
  const missingBins = structuredClone(histogram);
  (missingBins.encoding as Record<string, string[]>).bins = [];

  const pie = await fixture("pie-from-declared-whole.json");
  const outOfRangeShare = structuredClone(pie);
  const quantityMarkId = (outOfRangeShare.encoding as Record<string, string[]>).quantity![0]!;
  const share = (outOfRangeShare.marks as Record<string, unknown>[]).find(mark => mark.mark_id === quantityMarkId)!;
  share.value = "101";
  (share.derived as Record<string, unknown>).value = "101";

  for (const invalid of [reusedWhole, missingStackedWhole, emptyBin, missingBins, outOfRangeShare]) {
    expect(VisualDataSchema.safeParse(invalid).success).toBe(false);
  }
});
