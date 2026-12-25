/** Does a call run with git's lazy fetching off, and is the setting put back as it was whether the call returns or throws? */
import { afterEach, describe, expect, test } from "bun:test";
import { runWithoutLazyFetch } from "../src/run-without-lazy-fetch";

const SWITCH = "GIT_NO_LAZY_FETCH";
const before = process.env[SWITCH];

afterEach(() => {
  if (before === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = before;
});

describe("the call", () => {
  test("sees the switch on, and leaves no switch behind when there was none", async () => {
    delete process.env[SWITCH];

    const seen = await runWithoutLazyFetch(async () => process.env[SWITCH]);

    expect(seen).toBe("1");
    expect(process.env[SWITCH]).toBeUndefined();
  });

  test("puts back the value the process already had", async () => {
    process.env[SWITCH] = "0";

    await runWithoutLazyFetch(async () => undefined);

    expect(process.env[SWITCH]).toBe("0");
  });

  test("puts the setting back when the call throws, and the error is the call's own", async () => {
    delete process.env[SWITCH];
    const failure = new RangeError("the work failed");

    await expect(runWithoutLazyFetch(async () => { throw failure; })).rejects.toBe(failure);

    expect(process.env[SWITCH]).toBeUndefined();
  });
});
