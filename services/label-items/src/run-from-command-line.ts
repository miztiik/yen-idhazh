/** Which reference operation did the command line ask for, and what does it print? */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { declareReferenceCommand } from "./declare-reference-command";
import { printReport, report } from "./format-report";
import { runReferenceCommand } from "./run-reference-command";

export const CHECKOUT_ROOT = fileURLToPath(new URL("../../..", import.meta.url));

/** A path typed on the command line is relative to where it was typed. */
export const fromHere = (value: string | undefined) => value === undefined ? undefined : resolve(process.cwd(), value);
export const asNumber = (value: string | undefined) => value === undefined ? undefined : Number(value);

export async function runFromCommandLine(fields: Record<string, unknown>): Promise<void> {
  const given = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
  const command = declareReferenceCommand(z.string().min(1)).safeParse(given);
  if (!command.success) return printReport(report([z.prettifyError(command.error)], 2));
  printReport(await runReferenceCommand(command.data, CHECKOUT_ROOT));
}
