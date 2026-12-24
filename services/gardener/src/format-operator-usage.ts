/** How do an operator command's usage line and its help read? */
import type { OperatorCommand, OperatorOption } from "./declare-operator-command";

const spelled = (option: OperatorOption): string =>
  option.type === "flag" ? `--${option.name}` : `--${option.name} ${option.name.toUpperCase().replaceAll("-", "_")}`;

// A negatable flag's two words are two choices on the usage line and two names of one option in the help.
const choices = (option: OperatorOption, between: string): string =>
  option.negatable === true ? `${spelled(option)}${between}--no-${option.name}` : spelled(option);

const wordOf = (command: OperatorCommand, name: string): string =>
  command.positional?.name === name ? name : spelled(command.options.find(option => option.name === name)!);

export function formatOperatorUsage(command: OperatorCommand): string {
  const exclusive = command.exclusive ?? [];
  const words = ["[-h]"];
  if (exclusive.length > 0) words.push(`(${exclusive.map(name => wordOf(command, name)).join(" | ")})`);
  else if (command.positional !== undefined) words.push(command.positional.name);
  for (const option of command.options) {
    if (exclusive.includes(option.name)) continue;
    words.push(option.required === true ? spelled(option) : `[${choices(option, " | ")}]`);
  }
  return `usage: ${command.name} ${words.join(" ")}`;
}

function formatRows(title: string, rows: readonly (readonly [string, string])[]): string {
  const width = Math.max(...rows.map(([left]) => left.length));
  return [`${title}:`, ...rows.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`.trimEnd())].join("\n");
}

export function formatOperatorHelp(command: OperatorCommand): string {
  const sections = [formatOperatorUsage(command), command.summary];
  if (command.positional !== undefined) {
    sections.push(formatRows("positional arguments", [[command.positional.name, command.positional.help]]));
  }
  sections.push(formatRows("options", [
    ["-h, --help", "show this help message and exit"],
    ...command.options.map(option => [choices(option, ", "), option.help ?? ""] as const),
  ]));
  return `${sections.join("\n\n")}\n`;
}
