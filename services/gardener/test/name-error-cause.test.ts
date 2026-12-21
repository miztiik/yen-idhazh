/** Is an error named by its type and its place in the Gardener's own code, and never by what it said? */
import { describe, expect, test } from "bun:test";
import { CodePlaceSchema, ErrorTypeSchema, TaskPolicySchema } from "@idhazh/common-contracts";
import { TaskInputError } from "../src/declare-task-errors";
import { addUtcDays } from "../src/name-utc-periods";
import { nameErrorCause } from "../src/name-error-cause";

// What a fetched page might say, planted in an exception's text.
const FETCHED = "Breaking: click https://example.invalid/now";

function caught(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error("the action did not throw");
}

describe("the cause of an error", () => {
  test("is its type and the innermost line of this package it passed through", () => {
    const refusal = caught(() => addUtcDays(FETCHED, 1));

    const cause = nameErrorCause(refusal);

    expect(cause.error).toBe("TaskInputError");
    expect(cause.where).toMatch(/^src\/name-utc-periods\.ts:\d+$/);
    expect(CodePlaceSchema.safeParse(cause.where).success).toBe(true);
    expect(refusal).toBeInstanceOf(TaskInputError);
  });

  test("never holds what the error said, whatever the text planted in it", () => {
    const cause = nameErrorCause(caught(() => addUtcDays(FETCHED, 1)));

    expect(JSON.stringify(cause)).not.toContain("example.invalid");
    expect(JSON.stringify(cause)).not.toContain("Breaking");
  });

  test("names no place for an error raised wholly outside the package", () => {
    const failure = caught(() => { throw new RangeError(FETCHED); });

    expect(nameErrorCause(failure)).toEqual({ error: "RangeError", where: null });
  });

  test("is nothing at all for no error", () => {
    expect(nameErrorCause(null)).toEqual({ error: null, where: null });
    expect(nameErrorCause(undefined)).toEqual({ error: null, where: null });
  });

  test("reads a class name that the grammar of an error type refuses, as a name that it accepts", () => {
    class $Weird extends Error {}
    const validation = caught(() => TaskPolicySchema.parse({}));

    expect(nameErrorCause(new $Weird("x")).error).toBe("Weird");
    const zod = nameErrorCause(validation).error ?? "";
    expect(zod).toContain("ZodError");
    expect(ErrorTypeSchema.safeParse(zod).success).toBe(true);
  });

  test.each([["a string", "boom"], ["a number", 42], ["a plain object", { message: FETCHED }]])(
    "a value nobody threw as an error, %s, is named by a type of its own",
    (_label, thrown) => {
      const cause = nameErrorCause(thrown);

      expect(cause.error === "ThrownValue" || cause.error === "Object").toBe(true);
      expect(cause.where).toBeNull();
    },
  );

  test("a class whose name starts with a digit or holds nothing nameable still keeps the grammar", () => {
    const odd = Object.assign(new Error("x"), { constructor: { name: "9 lives" } });
    const blank = Object.assign(new Error("x"), { constructor: { name: "$$$" } });

    expect(ErrorTypeSchema.safeParse(nameErrorCause(odd).error).success).toBe(true);
    expect(nameErrorCause(blank).error).toBe("ThrownValue");
  });
});
