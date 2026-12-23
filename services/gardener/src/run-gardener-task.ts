/** What does running one task, or one shard of this wake, do to a checkout without pushing anything? */
import { resolve } from "node:path";
import { CommitShaSchema, RunIdSchema } from "@idhazh/common-contracts";
import { chooseOperatorTasks } from "./choose-operator-tasks";
import { OperatorUsageRefusal } from "./declare-operator-command";
import type { OperatorArguments, OperatorCommand } from "./declare-operator-command";
import { CODE_ROOT, DEFAULT_CONFIG_DIR } from "./name-operator-places";
import { utcDayOf } from "./name-utc-periods";
import { readGardenerDeclarations } from "./read-gardener-declarations";
import { readOperatorPeriodRange } from "./read-operator-period-range";
import { runOperatorCommand } from "./run-operator-command";
import { runOperatorShard } from "./run-operator-shard";

const COMMAND: OperatorCommand = {
  name: "run-gardener-task", summary: "Run one task, or one shard of this wake.",
  positional: { name: "name", help: "One task, by its name." },
  exclusive: ["name", "shard"],
  options: [
    { name: "shard", type: "integer", help: "One shard, counted from 0." },
    { name: "run-id", type: "text", required: true, help: "The run this is, as YYYY-MM-DD-N." },
    { name: "attempt", type: "integer", required: true, help: "Which attempt of that run. A re-run keeps its run id and counts this up." },
    { name: "repo-root", type: "text", help: "The checkout to run in. Defaults to this one." },
    { name: "config", type: "text" },
    { name: "git-sha", type: "text", required: true, help: "The commit this checkout is at, which the record names: git rev-parse HEAD." },
    { name: "from", type: "text", help: "Inclusive UTC date or month for a one-task backlog pass." },
    { name: "to", type: "text", help: "Inclusive UTC date or month for a one-task backlog pass." },
  ],
};

async function runGardenerTask(given: OperatorArguments): Promise<number> {
  const configDir = resolve(given.texts.get("config") ?? DEFAULT_CONFIG_DIR);
  const declarations = await readGardenerDeclarations(configDir);
  // Checked in this order, so one line is refused for one reason however many rules it breaks.
  const revision = given.texts.get("git-sha")!;
  if (!CommitShaSchema.safeParse(revision).success) {
    throw new OperatorUsageRefusal(`--git-sha takes the forty hex digits of a commit, not '${revision}'`);
  }
  const runId = given.texts.get("run-id")!;
  if (!RunIdSchema.safeParse(runId).success) throw new OperatorUsageRefusal(`--run-id takes YYYY-MM-DD-N, not '${runId}'`);
  const attempt = given.integers.get("attempt")!;
  if (attempt < 1) throw new OperatorUsageRefusal(`--attempt counts from 1, not ${attempt}`);
  const name = given.texts.get("name");
  const chosen = chooseOperatorTasks(name === undefined ? { shard: given.integers.get("shard")! } : { name }, declarations);
  const periodRange = readOperatorPeriodRange(
    given.texts.get("from"), given.texts.get("to"), name === undefined ? undefined : declarations.tasks.get(name),
  );
  return runOperatorShard({
    names: chosen.names, periodRange, configDir, declarations,
    repoRoot: resolve(given.texts.get("repo-root") ?? CODE_ROOT),
    identity: { run_id: runId, attempt, shard: chosen.shard, revision, today: utcDayOf(new Date()) },
  });
}

if (import.meta.main) process.exitCode = await runOperatorCommand(COMMAND, Bun.argv.slice(2), runGardenerTask);
