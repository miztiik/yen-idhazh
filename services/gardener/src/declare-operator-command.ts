/** What does one operator command take on its line, and what does that line come to once read? */

export type OperatorOption = Readonly<{
  // Written `--name`.
  name: string;
  // A flag takes no value. The others take one, and an integer's value is a whole number.
  type: "flag" | "text" | "integer";
  help?: string;
  required?: boolean;
  // A flag also written `--no-name`, as Python's `BooleanOptionalAction` adds it. The later of the two counts.
  negatable?: true;
}>;

export type OperatorCommand = Readonly<{
  // The name of its entry file, which its usage line and its refusals say.
  name: string;
  summary: string;
  options: readonly OperatorOption[];
  // The one word the command takes by its place on the line, when it takes one.
  positional?: Readonly<{ name: string; help: string }>;
  // Exactly one of these is given, each named as its option or as the positional.
  exclusive?: readonly string[];
}>;

/**
 * The values a line gave, by name. A flag given is in `flags`; a later value of one name replaces an earlier one, and a
 * negatable flag is there as the word given last, `name` or `no-name`.
 */
export type OperatorArguments = Readonly<{
  texts: ReadonlyMap<string, string>;
  integers: ReadonlyMap<string, number>;
  flags: ReadonlySet<string>;
}>;

/** The line was refused: why, without the usage line a person reads above it. */
export class OperatorUsageRefusal extends Error {
  override readonly name = "OperatorUsageRefusal";
}
