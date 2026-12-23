/** How does this wake split into shards, and which shard is the fullest? */
import { resolve } from "node:path";
import { planWholeWake } from "./choose-operator-tasks";
import type { OperatorArguments, OperatorCommand } from "./declare-operator-command";
import { formatShardListing } from "./format-gardener-listings";
import { formatGardenerPlanPayload } from "./format-gardener-plan-outputs";
import { DEFAULT_CONFIG_DIR } from "./name-operator-places";
import { readGardenerDeclarations } from "./read-gardener-declarations";
import { runOperatorCommand } from "./run-operator-command";

const COMMAND: OperatorCommand = {
  name: "list-gardener-shards", summary: "Show how this wake splits into shards.",
  options: [
    { name: "json", type: "flag", help: "Print the plan payload on one line, exactly as the plan job does." },
    { name: "config", type: "text" },
  ],
};

async function listGardenerShards(given: OperatorArguments): Promise<number> {
  const plan = planWholeWake(await readGardenerDeclarations(resolve(given.texts.get("config") ?? DEFAULT_CONFIG_DIR)));
  process.stdout.write(`${given.flags.has("json") ? formatGardenerPlanPayload(plan) : formatShardListing(plan).join("\n")}\n`);
  return 0;
}

if (import.meta.main) process.exitCode = await runOperatorCommand(COMMAND, Bun.argv.slice(2), listGardenerShards);
