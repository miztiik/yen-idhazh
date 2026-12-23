/** Which tasks are declared, and what does each keep and own? */
import { resolve } from "node:path";
import type { OperatorArguments, OperatorCommand } from "./declare-operator-command";
import { formatTaskListing } from "./format-gardener-listings";
import { DEFAULT_CONFIG_DIR } from "./name-operator-places";
import { readGardenerDeclarations } from "./read-gardener-declarations";
import { runOperatorCommand } from "./run-operator-command";

const COMMAND: OperatorCommand = {
  name: "list-gardener-tasks", summary: "List every declared task.",
  options: [{ name: "config", type: "text" }],
};

async function listGardenerTasks(given: OperatorArguments): Promise<number> {
  const declarations = await readGardenerDeclarations(resolve(given.texts.get("config") ?? DEFAULT_CONFIG_DIR));
  process.stdout.write(`${formatTaskListing(declarations.tasks).join("\n")}\n`);
  return 0;
}

if (import.meta.main) process.exitCode = await runOperatorCommand(COMMAND, Bun.argv.slice(2), listGardenerTasks);
