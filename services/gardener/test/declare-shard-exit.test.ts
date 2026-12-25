/** Does a shard that answered exit with the worst code any part of it earned, and does each code say what it means? */
import { describe, expect, test } from "bun:test";
import { SHARD_EXIT_MEANS, exitCodeOf, severityOf } from "../src/declare-shard-exit";
import type { ShardExitCode } from "../src/declare-shard-exit";
import type { RunGardenerShardResult } from "../src/declare-run-gardener-shard";
import { buildFailedTaskSummary, buildTaskSummary } from "./build-shard-reply";

type Landing = NonNullable<RunGardenerShardResult["landing"]>;
type Stop = NonNullable<RunGardenerShardResult["stopped_because"]>;

// What each way a shard came to rest, or did not, earns on its own.
const LANDING_CODES: Readonly<Record<Landing, number>> = { landed: 0, "already-on-main": 0, stale: 0, lost: 0, refused: 3 };
const STOP_CODES: Readonly<Record<Stop, number>> = { "listing-failed": 1, "check-refused": 2, crashed: 1 };
// The order a shard reports them in: the worst one it earned, 2 then 3 then 1 then 0.
const worst = (...codes: number[]): ShardExitCode => ([2, 3, 1, 0].find(code => codes.includes(code)) ?? 0) as ShardExitCode;

const endings: readonly (readonly [string, Pick<RunGardenerShardResult, "landing" | "stopped_because">, number])[] = [
  ...Object.entries(LANDING_CODES).map(([landing, code]) => [landing, { landing: landing as Landing, stopped_because: null }, code] as const),
  ...Object.entries(STOP_CODES).map(([stop, code]) => [stop, { landing: null, stopped_because: stop as Stop }, code] as const),
];

describe("the exit code of a shard that answered", () => {
  test.each(endings.flatMap(([word, ending, own]) => [false, true].flatMap(failed => [false, true].map(over_budget => ({ word, ending, own, failed, over_budget })))))(
    "$word, with a failed task: $failed, over its download budget: $over_budget, is the worst of its parts",
    ({ ending, own, failed, over_budget }) => {
      const finished = [buildTaskSummary("first"), failed ? buildFailedTaskSummary("second") : buildTaskSummary("second")];

      expect(exitCodeOf({ ...ending, over_budget, finished })).toBe(worst(own, failed || over_budget ? 1 : 0));
    },
  );

  test("a deferred task is not a failed one: nothing about it needs a person", () => {
    const deferred = buildTaskSummary("slow", { outcome: "deferred", stopped_because: "deferred", fault: "api-unavailable" });

    expect(exitCodeOf({ landing: "landed", stopped_because: null, over_budget: false, finished: [deferred] })).toBe(0);
  });

  test("a shard that stopped before any task ran has nothing finished and still earns its stop's code", () => {
    expect(exitCodeOf({ landing: null, stopped_because: "listing-failed", over_budget: false, finished: [] })).toBe(1);
    expect(exitCodeOf({ landing: null, stopped_because: "check-refused", over_budget: false, finished: [] })).toBe(2);
  });
});

describe("what each code means", () => {
  test("is one fixed sentence a code, the words a person already reads in a shard's summary", () => {
    expect(SHARD_EXIT_MEANS).toEqual({
      0: "no task failed",
      1: "a task or the shard itself failed, and a person reads why",
      2: "a gardener check refused the shard, and a person fixes the cause",
      3: "every push failed, and main refused the last one",
    });
  });
});

describe("the level a shard's last event is logged at", () => {
  test.each([
    ["a landing that came to rest", "landed", 0, "info"],
    ["main already holding the changes", "already-on-main", 0, "info"],
    ["a shard main moved past", "stale", 0, "warning"],
    ["a shard other writers kept landing before", "lost", 0, "warning"],
    ["a stale shard whose task failed, which is an error and no longer a warning", "stale", 1, "error"],
    ["a push main refused", "refused", 3, "error"],
    ["a shard a check refused", null, 2, "error"],
  ] as const)("%s is %s", (_name, landing, code, level) => {
    expect(severityOf({ landing }, code)).toBe(level);
  });
});
