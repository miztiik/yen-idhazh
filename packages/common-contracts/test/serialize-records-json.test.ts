import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { serializeRecordsJson } from "../src/serialize-records-json";

describe("record JSON serialization", () => {
  test("writes committed chart data with sorted keys and compact marks", () => {
    const raw = readFileSync(join(
      import.meta.dir, "..", "..", "..", "tests", "fixtures", "contracts", "visual-data",
      "bars-from-the-committed-plan.json",
    ), "utf8");
    const actual = serializeRecordsJson(JSON.parse(raw), new Set(["marks"]));
    expect(JSON.parse(actual)).toEqual(JSON.parse(raw));
    expect(actual.startsWith('{\n  "caption":')).toBe(true);
    expect(actual).toContain('    {"derived": null,"element_id": "entity-41-48"');
    expect(serializeRecordsJson(JSON.parse(actual), new Set(["marks"]))).toBe(actual);
  });

  test("escapes Unicode keys and leaves unnamed lists expanded", () => {
    const value = [{ "\u00e9": "ok" }];
    expect(serializeRecordsJson(value, new Set(["marks"])))
      .toBe('[\n  {\n    "\\u00e9": "ok"\n  }\n]\n');
  });
});
