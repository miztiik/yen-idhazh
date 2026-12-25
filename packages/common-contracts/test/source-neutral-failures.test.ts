/** Do the census and the item-health page agree on which failures a source owns? */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  countsAgainstSource, ItemHealthFailureCodeSchema, SOURCE_NEUTRAL_FAILURE_CODES,
} from "../src/schemas/item-health-failure.schema";

const page = readFileSync(new URL("../../../docs/architecture/sources/item-health.md", import.meta.url), "utf8")
  .replaceAll("\r\n", "\n");

function codesAfter(lead: string): Set<string> {
  const paragraph = page.slice(page.indexOf(lead) + lead.length).trimStart().split("\n\n")[0]!;
  return new Set([...paragraph.matchAll(/`([a-z_]+)`/g)].map(match => match[1]!));
}

test("the item-health page splits the codes the way the census does", () => {
  expect(codesAfter("never count against a source:")).toEqual(new Set(SOURCE_NEUTRAL_FAILURE_CODES));
  expect(codesAfter("can count against the source:"))
    .toEqual(new Set(ItemHealthFailureCodeSchema.options.filter(code => !SOURCE_NEUTRAL_FAILURE_CODES.has(code))));
});

test("only a failed row with a code the source owns counts against it", () => {
  expect(countsAgainstSource({ outcome: "ok", code: "too_short" })).toBe(false);
  expect(countsAgainstSource({ outcome: "failed", code: "too_short" })).toBe(true);
  expect(countsAgainstSource({ outcome: "failed", code: "model_timed_out" })).toBe(false);
  expect(countsAgainstSource({ outcome: "failed", code: null })).toBe(false);
});
