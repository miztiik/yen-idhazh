/** Does every ending of data-delivery become the Gardener's word for it, with its free text dropped and its paths cut at the bound? */
import { describe, expect, test } from "bun:test";
import type { MainDeliveryResult } from "@idhazh/data-delivery";
import { GARDENER_LANDING_WORDS, GardenerLandingError, MAX_LANDING_PATHS_NAMED } from "../src/declare-gardener-landing";
import { translateDeliveryResult } from "../src/translate-delivery-result";

const CANDIDATE = "a".repeat(40);
const BASE = "b".repeat(40);
const TIP = "c".repeat(40);
const result = (fields: Partial<MainDeliveryResult>): MainDeliveryResult => ({
  status: "landed", candidate: CANDIDATE, base: BASE, observed_tip: TIP, push_count: 1, refusal_paths: [], prepared: false,
  detail: "", ...fields,
});
const NOTHING_PUSHED = { candidate: null, base: null, push_count: 0 } as const;
const paths = (count: number) => Array.from({ length: count }, (_, index) => `state/old/file-${String(index).padStart(3, "0")}.txt`);

describe("the translation of each status the library ends with", () => {
  // The library's eight statuses, each as it really ends: with the pushes, the tip and the paths it proves.
  const ENDINGS: readonly (readonly [MainDeliveryResult["status"], Partial<MainDeliveryResult>])[] = [
    ["landed", {}],
    ["already-on-main", { ...NOTHING_PUSHED }],
    ["no-changes", { ...NOTHING_PUSHED, observed_tip: null }],
    ["stale", { ...NOTHING_PUSHED, refusal_paths: paths(2) }],
    ["lost", { push_count: 2 }],
    ["integrity-refused", { ...NOTHING_PUSHED, observed_tip: null, refusal_paths: paths(1) }],
    ["refused", { observed_tip: null }],
    ["preparation-failure", { ...NOTHING_PUSHED, observed_tip: null }],
  ];

  test("covers every word the Gardener has for a landing, once", () => {
    expect(ENDINGS.map(([status]) => status).sort()).toEqual([...GARDENER_LANDING_WORDS].sort());
  });

  test.each(ENDINGS)("%s keeps its word and the proof beside it, and drops the library's text and flag", (status, fields) => {
    const ended = result({ ...fields, status, detail: "::error::git said this" });

    const translated = translateDeliveryResult(ended);

    expect(translated).toEqual({
      outcome: status, candidate: ended.candidate, base: ended.base, observed_tip: ended.observed_tip, push_count: ended.push_count,
      refusal_paths: ended.refusal_paths, refusal_count: ended.refusal_paths.length,
    });
    expect(JSON.stringify(translated)).not.toContain("git said this");
  });
});

describe("the paths a landing names", () => {
  test("are the first of those the library named, cut at the bound, beside how many there were", () => {
    const named = paths(25);

    const translated = translateDeliveryResult(result({ status: "stale", ...NOTHING_PUSHED, refusal_paths: named }));

    expect(translated.refusal_paths).toEqual(named.slice(0, MAX_LANDING_PATHS_NAMED));
    expect(translated.refusal_count).toBe(25);
  });

  test.each([
    ["with a space", "state/old/a file.txt"],
    ["that climb out of the repository", "state/../outside.txt"],
    ["that hold a colon", "state/old/a:b.txt"],
  ])("%s are refused as a defect that names no path, so no workflow command can be built from one", (_label, path) => {
    const refusing = () => translateDeliveryResult(result({ status: "stale", ...NOTHING_PUSHED, refusal_paths: [path] }));

    expect(refusing).toThrow(GardenerLandingError);
    expect(() => refusing()).toThrow(/^a path the delivery named is outside the repository path grammar$/);
  });

  test("beyond the bound are never named, so only a path that would reach the reply is held to the grammar", () => {
    const translated = translateDeliveryResult(result({
      status: "stale", ...NOTHING_PUSHED, refusal_paths: [...paths(MAX_LANDING_PATHS_NAMED), "state/old/a file.txt"],
    }));

    expect(translated.refusal_count).toBe(MAX_LANDING_PATHS_NAMED + 1);
  });
});

describe("a result that breaks the proof the library only checks on its own command line", () => {
  test.each([
    ["a candidate pushed zero times", result({ push_count: 0 })],
    ["a push with no candidate", result({ candidate: null, base: null })],
    ["a candidate with no parent", result({ base: null })],
    ["a landing with no tip that holds it", result({ observed_tip: null })],
    ["a commit that is not a 40-digit one", result({ observed_tip: "c".repeat(64) })],
  ])("%s is raised as a defect", (_label, broken) => {
    expect(() => translateDeliveryResult(broken)).toThrow(GardenerLandingError);
    expect(() => translateDeliveryResult(broken)).toThrow(/^the delivery's result breaks the landing contract$/);
  });
});
