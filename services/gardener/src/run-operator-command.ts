/** How does one operator command run: its line read, its refusal said, and its exit status given back? */
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { createConfigRefusal } from "./declare-gardener-protocol";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { OperatorUsageRefusal } from "./declare-operator-command";
import type { OperatorArguments, OperatorCommand } from "./declare-operator-command";
import { formatOperatorHelp, formatOperatorUsage } from "./format-operator-usage";
import { CODE_ROOT } from "./name-operator-places";
import { parseOperatorArguments } from "./parse-operator-arguments";
import { reportGardenerFailure, reportGardenerRefusal } from "./report-gardener-failure";

/**
 * Run `run` with what the line gave. A refused line and a refused config exit 2 with their reason on standard
 * error, and anything else that was thrown is reported the way every Gardener owner reports it.
 */
export async function runOperatorCommand(
  command: OperatorCommand, args: readonly string[], run: (given: OperatorArguments) => Promise<number>,
): Promise<number> {
  try {
    const given = parseOperatorArguments(command, args);
    if (given === "help") {
      process.stdout.write(formatOperatorHelp(command));
      return 0;
    }
    return await run(given);
  } catch (error) {
    if (error instanceof OperatorUsageRefusal) {
      writeLogLine(`${formatOperatorUsage(command)}\n${command.name}: error: ${error.message}`);
      return 2;
    }
    const report = error instanceof GardenerDeclarationRefusal
      ? reportGardenerRefusal(createConfigRefusal({ file: error.file, rule: error.rule }))
      : reportGardenerFailure(error, CODE_ROOT);
    writeLogLine(report.line);
    return report.exitCode;
  }
}
