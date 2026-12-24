/** Is one operator's line read as Python's `argparse` reads it, and refused in its words? */
import { describe, expect, test } from "bun:test";
import { OperatorUsageRefusal } from "../src/declare-operator-command";
import type { OperatorCommand } from "../src/declare-operator-command";
import { parseOperatorArguments } from "../src/parse-operator-arguments";

const COMMAND: OperatorCommand = {
  name: "sample", summary: "A command with one of each kind of word.",
  positional: { name: "name", help: "One task." },
  exclusive: ["name", "shard"],
  options: [
    { name: "shard", type: "integer" },
    { name: "run-id", type: "text", required: true },
    { name: "attempt", type: "integer", required: true },
    { name: "json", type: "flag" },
  ],
};

const read = (line: string) => parseOperatorArguments(COMMAND, line.split(" ").filter(word => word !== ""));

const refusalOf = (line: string): string => {
  try {
    read(line);
  } catch (error) {
    if (error instanceof OperatorUsageRefusal) return error.message;
    throw error;
  }
  return "not refused";
};

describe("a line that reads", () => {
  test("gives each value by name, the one word by its place, and a later value over an earlier one", () => {
    const given = read("traces --run-id=2026-09-27-1 --attempt 1 --json --attempt 3");

    if (given === "help") throw new Error("not help");
    expect([given.texts.get("name"), given.texts.get("run-id"), given.integers.get("attempt"), given.flags.has("json")])
      .toEqual(["traces", "2026-09-27-1", 3, true]);
  });

  test("takes a negative number for a value, not for an option", () => {
    const given = read("--shard -1 --run-id x --attempt -2");

    if (given === "help") throw new Error("not help");
    expect([given.integers.get("shard"), given.integers.get("attempt")]).toEqual([-1, -2]);
  });

  test("asks for help with -h or --help, before anything it lacks", () => {
    expect([read("-h"), read("--shard 1 --help")]).toEqual(["help", "help"]);
  });

  test("keeps the later of a negatable flag's two words", () => {
    const command: OperatorCommand = { ...COMMAND, options: [...COMMAND.options, { name: "dry-run", type: "flag", negatable: true }] };
    const flagsOf = (line: string) => {
      const given = parseOperatorArguments(command, line.split(" "));
      if (given === "help") throw new Error("not help");
      return [...given.flags].filter(word => word.endsWith("dry-run"));
    };

    expect([
      flagsOf("x --run-id x --attempt 1 --dry-run --no-dry-run"),
      flagsOf("x --run-id x --attempt 1 --no-dry-run --dry-run"),
    ]).toEqual([["no-dry-run"], ["dry-run"]]);
    expect(() => parseOperatorArguments(command, ["--no-dry-run=1"]))
      .toThrow("argument --dry-run/--no-dry-run: ignored explicit argument '1'");
  });
});

describe("a line that is refused", () => {
  test.each([
    ["", "the following arguments are required: --run-id, --attempt"],
    ["--run-id x --attempt 1", "one of the arguments name --shard is required"],
    ["traces --shard 0 --run-id x --attempt 1", "argument --shard: not allowed with argument name"],
    ["--shard 0 traces --run-id x --attempt 1", "argument name: not allowed with argument --shard"],
    ["--shard 1.5 --run-id x --attempt 1", "argument --shard: invalid int value: '1.5'"],
    ["--run-id --attempt 1 traces", "argument --run-id: expected one argument"],
    ["traces --attempt 1 --run-id", "argument --run-id: expected one argument"],
    ["traces --run-id x --attempt 1 --json=yes", "argument --json: ignored explicit argument 'yes'"],
    ["traces --run-id x --attempt 1 --nope again", "unrecognized arguments: --nope again"],
    ["--help=x", "argument -h/--help: ignored explicit argument 'x'"],
  ])("'%s' because %s", (line, reason) => {
    expect(refusalOf(line)).toBe(reason);
  });
});
