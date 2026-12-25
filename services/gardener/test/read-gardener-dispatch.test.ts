/** Does a wake read its manual dispatch the way the runner writes it, and refuse what it cannot read? */
import { describe, expect, test } from "bun:test";
import { GardenerDispatchRefusal } from "../src/declare-gardener-refusals";
import { readGardenerDispatch } from "../src/read-gardener-dispatch";

const DISPATCH = "workflow_dispatch";
const buildEventText = (values: Record<string, unknown>) => JSON.stringify({ inputs: values });

function captureRefusal(eventName: string | undefined, eventText: string | undefined): GardenerDispatchRefusal {
  try {
    readGardenerDispatch(eventName, eventText);
  } catch (error) {
    expect(error).toBeInstanceOf(GardenerDispatchRefusal);
    return error as GardenerDispatchRefusal;
  }
  throw new Error("the dispatch was not refused");
}

describe("an event that is not a manual dispatch", () => {
  test("carries no selection and its file is never read", () => {
    expect(readGardenerDispatch("schedule", undefined)).toEqual({ event: "schedule", telemetry_proof: false, force: false });
    expect(readGardenerDispatch("schedule", "not JSON")).toEqual({ event: "schedule", telemetry_proof: false, force: false });
    expect(readGardenerDispatch(undefined, undefined)).toEqual({ event: "", telemetry_proof: false, force: false });
  });
});

describe("the inputs of a manual dispatch", () => {
  test.each([
    ["the booleans", { telemetry_proof: true, force: false }, { telemetry_proof: true, force: false }],
    ["their words", { telemetry_proof: "true", force: "false" }, { telemetry_proof: true, force: false }],
    ["a forced proof", { telemetry_proof: "true", force: "true" }, { telemetry_proof: true, force: true }],
    ["a force with no proof", { telemetry_proof: "false", force: "true" }, { telemetry_proof: false, force: true }],
    ["a force the planner cannot read, with no proof", { telemetry_proof: "false", force: "banana" }, { telemetry_proof: false, force: false }],
    ["no input at all", {}, { telemetry_proof: false, force: false }],
  ])("%s are read as the runner means them", (_label, given, expected) => {
    expect(readGardenerDispatch(DISPATCH, buildEventText(given))).toEqual({ event: DISPATCH, ...expected });
  });

  test("an event with no `inputs` key says no to both", () => {
    expect(readGardenerDispatch(DISPATCH, "{}")).toEqual({ event: DISPATCH, telemetry_proof: false, force: false });
  });

  test.each([
    ["a capitalised word", "True"],
    ["a number", 1],
    ["zero", 0],
    ["null", null],
    ["another word", "yes"],
    ["a list", []],
  ])("%s is neither yes nor no, and is refused naming the input", (_label, value) => {
    const refusal = captureRefusal(DISPATCH, buildEventText({ telemetry_proof: value }));

    expect(refusal.rule).toBe("gardener dispatch input telemetry_proof must be boolean");
  });

  test("beside a proof, a `force` that is neither yes nor no is refused naming that input", () => {
    expect(captureRefusal(DISPATCH, buildEventText({ telemetry_proof: "true", force: "banana" })).rule)
      .toBe("gardener dispatch input force must be boolean");
  });
});

describe("an event the wake cannot read", () => {
  test.each([
    ["no file", undefined],
    ["a file that is not JSON", "{"],
    ["an empty file", ""],
  ])("%s is refused as unreadable", (_label, text) => {
    expect(captureRefusal(DISPATCH, text).rule).toBe("could not read the gardener workflow dispatch event");
  });

  test.each([
    ["a list", "[]"],
    ["a string", '"inputs"'],
    ["null", "null"],
    ["inputs that are null", '{"inputs":null}'],
    ["inputs that are a list", '{"inputs":[]}'],
    ["inputs that are a string", '{"inputs":"force"}'],
  ])("%s is refused: the inputs must be an object", (_label, text) => {
    expect(captureRefusal(DISPATCH, text).rule).toBe("gardener workflow dispatch inputs must be an object");
  });
});
