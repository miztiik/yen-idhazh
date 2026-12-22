/** Does each ending of a landing become the shard report's own words, and one its last event admits? */
import { describe, expect, test } from "bun:test";
import { ShardPublishedDataSchema } from "@idhazh/common-contracts";
import { GardenerLandingError, MAX_LANDING_PATHS_NAMED } from "../src/declare-gardener-landing";
import type { GardenerLanding } from "../src/declare-gardener-landing";
import { refuseLanding } from "../src/declare-landing-checks";
import { projectLanding } from "../src/land-shard-commit";
import type { ShardLanded } from "../src/land-shard-commit";

const CANDIDATE = "a".repeat(40);
const BASE = "b".repeat(40);
const TIP = "c".repeat(40);
const RECORD = "state/raw/gardener/2026/09/27/record.json";
const NOTHING_PUSHED = { candidate: null, base: null, push_count: 0 } as const;
const paths = (count: number) => Array.from({ length: count }, (_, index) => `state/old/file-${String(index).padStart(3, "0")}.txt`);
const delivered = (fields: Partial<GardenerLanding>): ShardLanded => ({
  kind: "delivered",
  landing: { outcome: "landed", candidate: CANDIDATE, base: BASE, observed_tip: TIP, push_count: 1, refusal_paths: [], refusal_count: 0, ...fields },
});
const ENDING = { stale_paths: [], stale_count: 0, stopped_because: null, check: null } as const;

// What the shard's last event says of each: the report's fields spread into the event, and the event's own rules held to them.
function eventOf(ending: ReturnType<typeof projectLanding>) {
  return ShardPublishedDataSchema.safeParse({
    severity: "info", shard: 0, run_id: "2026-09-27-123", attempt: 1, tasks: ["traces"], failed_tasks: [], landing: ending.landing,
    stopped_because: ending.stopped_because, push_try: ending.push_try, push_tries: 6, record: ending.landing === null ? null : RECORD,
    stale_paths: ending.stale_paths, stale_count: ending.stale_count, downloaded_bytes: null, over_budget: false, max_downloaded_mb: 128,
    exit_code: 0, means: "no task failed", error: null, where: null,
  });
}

describe("the ending of a delivery that came to rest", () => {
  test.each<readonly [label: string, landed: ShardLanded, expected: ReturnType<typeof projectLanding>]>([
    ["landed on the first try names its candidate", delivered({}), { ...ENDING, landing: "landed", commit: CANDIDATE, push_try: 1 }],
    ["landed on the third try says so", delivered({ push_count: 3 }), { ...ENDING, landing: "landed", commit: CANDIDATE, push_try: 3 }],
    ["already on main names the tip that holds it, and counts its one look as the first try",
      delivered({ outcome: "already-on-main", ...NOTHING_PUSHED }), { ...ENDING, landing: "already-on-main", commit: TIP, push_try: 1 }],
    ["already on main after a rejected push names the tip and not the rejected candidate",
      delivered({ outcome: "already-on-main" }), { ...ENDING, landing: "already-on-main", commit: TIP, push_try: 1 }],
    ["stale names the paths main changed, and no commit",
      delivered({ outcome: "stale", ...NOTHING_PUSHED, refusal_paths: paths(2), refusal_count: 2 }),
      { ...ENDING, landing: "stale", commit: null, push_try: 1, stale_paths: paths(2), stale_count: 2 }],
    ["stale with more paths than the bound names the first and counts all",
      delivered({ outcome: "stale", ...NOTHING_PUSHED, refusal_paths: paths(MAX_LANDING_PATHS_NAMED), refusal_count: 25 }),
      { ...ENDING, landing: "stale", commit: null, push_try: 1, stale_paths: paths(MAX_LANDING_PATHS_NAMED), stale_count: 25 }],
    ["lost says on which try, and names no commit", delivered({ outcome: "lost", push_count: 2 }), { ...ENDING, landing: "lost", commit: null, push_try: 2 }],
    ["refused names no commit", delivered({ outcome: "refused", push_count: 2, observed_tip: null }), { ...ENDING, landing: "refused", commit: null, push_try: 2 }],
  ])("%s", (_label, landed, expected) => {
    const ending = projectLanding(landed);

    expect(ending).toEqual(expected);
    expect(eventOf(ending).success).toBe(true);
  });
});

describe("the ending of a landing that was refused as unsafe", () => {
  const FIRST = "state/old/file-000.txt";
  test.each<readonly [label: string, landed: ShardLanded, path: string | null]>([
    ["by the delivery, naming its first path", delivered({ outcome: "integrity-refused", ...NOTHING_PUSHED, refusal_paths: [FIRST, "state/old/z.txt"], refusal_count: 2 }), FIRST],
    ["by the delivery, naming no path", delivered({ outcome: "integrity-refused", ...NOTHING_PUSHED }), null],
  ])("%s is a stop on the check that refuses a landing, and rests nowhere", (_label, landed, path) => {
    const ending = projectLanding(landed);

    expect(ending).toEqual({
      landing: null, commit: null, push_try: null, stale_paths: [], stale_count: 0, stopped_because: "check-refused", check: refuseLanding("landing-integrity", path),
    });
    expect(eventOf(ending).success).toBe(true);
  });

  test("by a check before git was asked keeps its own word and path", () => {
    const check = refuseLanding("deletion-unlisted", "state/old/gone.txt");

    expect(projectLanding({ kind: "check-refused", check })).toEqual({
      landing: null, commit: null, push_try: null, stale_paths: [], stale_count: 0, stopped_because: "check-refused", check,
    });
  });
});

describe("a delivery a shard cannot report as an ending", () => {
  test.each([
    ["git could not prepare it", delivered({ outcome: "preparation-failure", ...NOTHING_PUSHED, observed_tip: null }), "preparation-failed"],
    ["it found nothing to land, though the record is always there", delivered({ outcome: "no-changes", ...NOTHING_PUSHED, observed_tip: null }), "nothing-to-land"],
    ["it was already on main and names no tip that holds it", delivered({ outcome: "already-on-main", ...NOTHING_PUSHED, observed_tip: null }), "result-breaks-contract"],
    ["it was stale and names no path main changed", delivered({ outcome: "stale", ...NOTHING_PUSHED }), "result-breaks-contract"],
  ])("%s is raised as a defect", (_label, landed, reason) => {
    const raised = (() => {
      try {
        return projectLanding(landed);
      } catch (error) {
        return error;
      }
    })();

    expect(raised).toBeInstanceOf(GardenerLandingError);
    expect(raised).toMatchObject({ reason });
  });
});
