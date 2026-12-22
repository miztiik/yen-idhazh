/** Does every way a landing can end leave an exit status for the append owner, and the one the Python appender left? */
import { describe, expect, test } from "bun:test";
import { decidePublishExitStatus } from "../src/decide-publish-exit-status";
import { GARDENER_LANDING_WORDS } from "../src/declare-gardener-landing";

// The Python appender's `exit_code`: evidence that is on main, or had nothing to land, is a job that did its work; a delivery that
// refused the files as unsafe is a refusal; every other ending left the evidence off main.
const ON_MAIN = ["landed", "already-on-main", "no-changes"] as const;
const exit = (word: (typeof GARDENER_LANDING_WORDS)[number]) => decidePublishExitStatus({ landing: word });

describe("the exit status of an append", () => {
  test.each(ON_MAIN)("is 0 when the landing is %s", word => {
    expect(exit(word)).toBe(0);
  });

  test("is 2 for a delivery that refused the files as unsafe, and for no other ending", () => {
    expect(exit("integrity-refused")).toBe(2);
    expect(GARDENER_LANDING_WORDS.filter(word => exit(word) === 2)).toEqual(["integrity-refused"]);
  });

  test.each(GARDENER_LANDING_WORDS.filter(word => !(ON_MAIN as readonly string[]).includes(word) && word !== "integrity-refused"))("is 1 when the landing is %s: the evidence did not reach main and the job runs again", word => {
    expect(exit(word)).toBe(1);
  });
});
