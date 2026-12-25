/** Does the landing schema admit exactly the deliveries the proof allows, and does a defect carry a sentence of its own? */
import { describe, expect, test } from "bun:test";
import {
  GARDENER_LANDING_ERROR_REASONS, GardenerLandingError, GardenerLandingSchema, MAX_LANDING_PATHS_NAMED,
} from "../src/declare-gardener-landing";

const CANDIDATE = "a".repeat(40);
const BASE = "b".repeat(40);
const TIP = "c".repeat(40);
const landing = (fields: Record<string, unknown>) => ({
  outcome: "landed", candidate: CANDIDATE, base: BASE, observed_tip: TIP, push_count: 1, refusal_paths: [], refusal_count: 0, ...fields,
});
const NOTHING_PUSHED = { candidate: null, base: null, push_count: 0 };
const paths = (count: number) => Array.from({ length: count }, (_, index) => `state/old/file-${index}.txt`);

describe("a delivery the proof allows", () => {
  test.each([
    ["landed", landing({})],
    ["a landing that found everything already there", landing({ outcome: "already-on-main", ...NOTHING_PUSHED })],
    ["a delivery with nothing to deliver", landing({ outcome: "no-changes", ...NOTHING_PUSHED, observed_tip: null })],
    ["a stale one that pushed nothing", landing({ outcome: "stale", ...NOTHING_PUSHED, refusal_paths: paths(1), refusal_count: 1 })],
    ["a lost one", landing({ outcome: "lost", push_count: 2 })],
    ["a refused one whose push could not be confirmed", landing({ outcome: "refused", observed_tip: null })],
    ["an unsafe one that named its path", landing({ outcome: "integrity-refused", ...NOTHING_PUSHED, observed_tip: null, refusal_paths: paths(1), refusal_count: 1 })],
    ["one git could not prepare", landing({ outcome: "preparation-failure", ...NOTHING_PUSHED, observed_tip: null })],
    ["a stale one whose paths were cut at the bound", landing({ outcome: "stale", ...NOTHING_PUSHED, refusal_paths: paths(MAX_LANDING_PATHS_NAMED), refusal_count: 200 })],
  ])("%s", (_label, delivery) => {
    expect(GardenerLandingSchema.safeParse(delivery).success).toBe(true);
  });
});

describe("a delivery that lies about itself", () => {
  test.each([
    ["names a candidate with no parent", landing({ base: null }), "base"],
    ["names a parent with no candidate", landing({ candidate: null }), "base"],
    ["names a candidate that was never pushed", landing({ push_count: 0 }), "push_count"],
    ["pushed with no candidate to name", landing({ candidate: null, base: null }), "push_count"],
    ["landed with no tip that holds it", landing({ observed_tip: null }), "candidate"],
    ["landed and pushed nothing", landing({ ...NOTHING_PUSHED }), "candidate"],
    ["counts more paths than it names under the bound", landing({ refusal_paths: paths(1), refusal_count: 2 }), "refusal_count"],
    ["names more paths than it counts", landing({ refusal_paths: paths(2), refusal_count: 1 }), "refusal_count"],
    ["names a path outside the repository path grammar", landing({ refusal_paths: ["state/old/a file.txt"], refusal_count: 1 }), "refusal_paths.0"],
    ["names more paths than the bound", landing({ refusal_paths: paths(MAX_LANDING_PATHS_NAMED + 1), refusal_count: MAX_LANDING_PATHS_NAMED + 1 }), "refusal_paths"],
    ["names a commit that is not a 40-digit one", landing({ observed_tip: "c".repeat(64) }), "observed_tip"],
    ["ends in a word that is not one of the eight", landing({ outcome: "merged" }), "outcome"],
    ["carries a key of its own", landing({ detail: "git said no" }), ""],
  ])("%s", (_label, delivery, where) => {
    const parsed = GardenerLandingSchema.safeParse(delivery);

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map(issue => issue.path.join("."))).toContain(where);
  });
});

describe("a landing defect", () => {
  test.each(GARDENER_LANDING_ERROR_REASONS)("%s names its reason, and says one sentence that quotes nothing", reason => {
    const error = new GardenerLandingError(reason);

    expect(error).toBeInstanceOf(Error);
    expect([error.name, error.reason]).toEqual(["GardenerLandingError", reason]);
    expect(error.message).toMatch(/^[a-z][a-z' ,-]+$/);
  });
});
