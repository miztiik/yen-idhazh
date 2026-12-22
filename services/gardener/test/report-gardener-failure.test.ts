/** Does a failed owner leave one line that names the failure and where it was raised, and never what its message said? */
import { afterAll, describe, expect, test } from "bun:test";
import { ErrorTypeSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { GardenerTaskError } from "../src/capture-gardener-failure";
import { createCheckRefusal, createConfigRefusal, createGardenerRefusal, createUnconfirmedRefusal } from "../src/declare-gardener-protocol";
import { reportGardenerFailure, reportGardenerRefusal } from "../src/report-gardener-failure";
import { makeCheckoutRoot, removeCheckoutRoots, SERVICE_ROOT } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

// Text no report may repeat.
const MARKER = "marker-text-from-a-message";

describe("a refused reply", () => {
  test("a refused config leaves CONFIG_REFUSED, its file and its rule on one line, and exits 2", () => {
    expect(reportGardenerRefusal(createConfigRefusal({ file: "config/gardener/seen.json", rule: "too_small@window.value" }))).toEqual({
      line: "CONFIG_REFUSED config/gardener/seen.json too_small@window.value", exitCode: 2,
    });
  });

  test("a refused check leaves CHECK_REFUSED, the runner whose evidence it was and the check on one line, and exits 2", () => {
    expect(reportGardenerRefusal(createCheckRefusal({ id: "bytes-changed", job: "plan" }))).toEqual({
      line: "CHECK_REFUSED plan bytes-changed", exitCode: 2,
    });
    expect(reportGardenerRefusal(createCheckRefusal({ id: "evidence-absent", job: "history" })).line).toBe("CHECK_REFUSED history evidence-absent");
  });

  test("a refused check that is about no runner's evidence leaves CHECK_REFUSED and the check alone", () => {
    expect(reportGardenerRefusal(createCheckRefusal({ id: "not-on-revision", job: null }))).toEqual({
      line: "CHECK_REFUSED not-on-revision", exitCode: 2,
    });
  });

  test("an unconfirmed push leaves UNCONFIRMED and the commit it was pushing, and exits 2", () => {
    const candidate = "0123456789abcdef0123456789abcdef01234567";

    expect(reportGardenerRefusal(createUnconfirmedRefusal(candidate))).toEqual({ line: `UNCONFIRMED ${candidate}`, exitCode: 2 });
  });

  test("any other refusal leaves its code alone and exits 2", () => {
    expect(reportGardenerRefusal(createGardenerRefusal("INPUT"))).toEqual({ line: "INPUT", exitCode: 2 });
    expect(reportGardenerRefusal(createGardenerRefusal("DELIVERY"))).toEqual({ line: "DELIVERY", exitCode: 2 });
  });
});

describe("a refusal or a coded failure", () => {
  test("leaves its code alone and exits 2, whatever it was caused by", () => {
    const failure = new GardenerTaskError("GARDENER_READY_IDENTITY", new Error(MARKER));

    expect(reportGardenerFailure(failure, SERVICE_ROOT)).toEqual({ line: "GARDENER_READY_IDENTITY", exitCode: 2 });
  });

  test("a run that was told to stop is CANCELLED, whatever the failure that followed", () => {
    expect(reportGardenerFailure(new TypeError(MARKER), SERVICE_ROOT, true)).toEqual({ line: "CANCELLED", exitCode: 2 });
    expect(reportGardenerFailure(new GardenerTaskError("INPUT"), SERVICE_ROOT, true)).toEqual({ line: "CANCELLED", exitCode: 2 });
  });
});

describe("a crash", () => {
  test("names its type and the place in this checkout's own code, relative with POSIX separators, and exits 1", () => {
    const { line, exitCode } = reportGardenerFailure(new TypeError(MARKER), SERVICE_ROOT);

    expect(line).toMatch(/^GARDENER_TASK_FAILED TypeError at test\/report-gardener-failure\.test\.ts:\d+$/);
    expect(line).not.toContain(MARKER);
    expect(exitCode).toBe(1);
  });

  test("names no place when no frame is in the checkout, and never a path outside it", async () => {
    const { line } = reportGardenerFailure(new Error(MARKER), await makeCheckoutRoot());

    expect(line).toBe("GARDENER_TASK_FAILED Error");
  });

  test("keeps the letters of a class named with a character the type grammar refuses", async () => {
    const error = new Error(MARKER);
    error.name = "$ZodError";

    const { line } = reportGardenerFailure(error, await makeCheckoutRoot());

    expect(line).toBe("GARDENER_TASK_FAILED ZodError");
    expect(ErrorTypeSchema.safeParse(line.split(" ")[1]).success).toBe(true);
  });

  test("names a validation error by a type the grammar accepts, and no place: its stack holds no frame", () => {
    const failure = (() => { try { z.string().parse(MARKER.length); } catch (error) { return error; } })();

    expect(reportGardenerFailure(failure, SERVICE_ROOT)).toEqual({ line: "GARDENER_TASK_FAILED ZodError", exitCode: 1 });
  });

  test("looks through the unexpected-failure wrapper to what it wraps, and exits 1 for it", () => {
    const wrapped = new GardenerTaskError("GARDENER_TASK_FAILED", new RangeError(MARKER));

    const { line, exitCode } = reportGardenerFailure(wrapped, SERVICE_ROOT);

    expect(line).toMatch(/^GARDENER_TASK_FAILED RangeError at test\/report-gardener-failure\.test\.ts:\d+$/);
    expect(line).not.toContain(MARKER);
    expect(exitCode).toBe(1);
  });

  test("a value that is not an error is a crash of type Error with no place", () => {
    expect(reportGardenerFailure(MARKER, SERVICE_ROOT)).toEqual({ line: "GARDENER_TASK_FAILED Error", exitCode: 1 });
  });
});
