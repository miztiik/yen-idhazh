/** What does one operator's command line say, read the way Python's `argparse` reads it and refused in its words? */
import { parseArgs } from "node:util";
import { OperatorUsageRefusal } from "./declare-operator-command";
import type { OperatorArguments, OperatorCommand } from "./declare-operator-command";

// A word like -1 or -.5 is a value and not an option, because no option of these commands looks like a number.
const NEGATIVE_NUMBER = /^-(?:\d+|\d*\.\d+)$/;
// What Python's int() takes: a sign, digits with single underscores between them, and space around the whole.
const WHOLE_NUMBER = /^\s*[+-]?\d(?:_?\d)*\s*$/;

const looksLikeOption = (word: string): boolean =>
  word.startsWith("-") && word.length > 1 && !NEGATIVE_NUMBER.test(word) && !word.includes(" ");

/**
 * Read `args` for `command`, or "help" when the line asks for it. A line is refused for the first fault met on the
 * way through it, and only then for what it lacks and last for the words nothing takes, in that order.
 */
export function parseOperatorArguments(command: OperatorCommand, args: readonly string[]): OperatorArguments | "help" {
  const takers = new Map(command.options.flatMap(option => [
    [option.name, option] as const,
    ...(option.negatable === true ? [[`no-${option.name}`, option] as const] : []),
  ]));
  const { tokens } = parseArgs({
    args: [...args], strict: false, allowPositionals: true, tokens: true,
    options: {
      help: { type: "boolean", short: "h" },
      ...Object.fromEntries([...takers].map(([word, option]) => [word, { type: option.type === "flag" ? "boolean" as const : "string" as const }])),
    },
  });
  const texts = new Map<string, string>();
  const integers = new Map<string, number>();
  const flags = new Set<string>();
  const given = new Set<string>();
  const unrecognized = new Set<number>();
  const shown = (name: string): string => command.positional?.name === name ? name : `--${name}`;

  // Records that `name` was given, refusing it beside another member of its exclusive group.
  const take = (name: string): void => {
    if (command.exclusive?.includes(name)) {
      const other = command.exclusive.find(member => member !== name && given.has(member));
      if (other !== undefined) throw new OperatorUsageRefusal(`argument ${shown(name)}: not allowed with argument ${shown(other)}`);
    }
    given.add(name);
  };
  const takePositional = (index: number, word: string): void => {
    const positional = command.positional;
    if (positional === undefined || given.has(positional.name)) {
      unrecognized.add(index);
      return;
    }
    take(positional.name);
    texts.set(positional.name, word);
  };

  let lastOption = -1;
  for (const token of tokens) {
    if (token.kind === "option-terminator") continue;
    if (token.kind === "positional") {
      takePositional(token.index, token.value);
      continue;
    }
    // A group of short options is one word of the line, and is judged once, by its first.
    if (token.index === lastOption) continue;
    lastOption = token.index;
    const word = args[token.index]!;
    if (NEGATIVE_NUMBER.test(word)) {
      takePositional(token.index, word);
      continue;
    }
    if (token.name === "help") {
      const attached = token.value ?? (!word.startsWith("--") && word.length > 2 ? word.slice(2) : undefined);
      if (attached !== undefined) throw new OperatorUsageRefusal(`argument -h/--help: ignored explicit argument '${attached}'`);
      return "help";
    }
    const option = takers.get(token.name);
    if (option === undefined) {
      unrecognized.add(token.index);
      continue;
    }
    if (option.type === "flag") {
      if (token.value !== undefined) {
        const named = option.negatable === true ? `--${option.name}/--no-${option.name}` : `--${option.name}`;
        throw new OperatorUsageRefusal(`argument ${named}: ignored explicit argument '${token.value}'`);
      }
      take(option.name);
      flags.delete(option.name);
      flags.delete(`no-${option.name}`);
      flags.add(token.name);
      continue;
    }
    const value = token.value;
    if (value === undefined || (!token.inlineValue && looksLikeOption(value))) {
      throw new OperatorUsageRefusal(`argument --${option.name}: expected one argument`);
    }
    if (option.type === "text") {
      take(option.name);
      texts.set(option.name, value);
      continue;
    }
    const number = Number(value.replaceAll("_", "").trim());
    if (!WHOLE_NUMBER.test(value) || !Number.isSafeInteger(number)) {
      throw new OperatorUsageRefusal(`argument --${option.name}: invalid int value: '${value}'`);
    }
    take(option.name);
    integers.set(option.name, number);
  }

  const missing = command.options.filter(option => option.required === true && !given.has(option.name));
  if (missing.length > 0) {
    throw new OperatorUsageRefusal(`the following arguments are required: ${missing.map(option => `--${option.name}`).join(", ")}`);
  }
  if (command.exclusive !== undefined && !command.exclusive.some(member => given.has(member))) {
    throw new OperatorUsageRefusal(`one of the arguments ${command.exclusive.map(shown).join(" ")} is required`);
  }
  if (unrecognized.size > 0) {
    throw new OperatorUsageRefusal(`unrecognized arguments: ${[...unrecognized].sort((left, right) => left - right).map(index => args[index]).join(" ")}`);
  }
  return { texts, integers, flags };
}
