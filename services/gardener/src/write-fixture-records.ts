/** Which Gardener record rows does a test copy of the site hold, filed through the ledger door without delivery? */
import { basename, dirname, resolve } from "node:path";
import { CollectionPruneRowSchema } from "@idhazh/common-contracts";
import type { CollectionPruneRow } from "@idhazh/common-contracts";
import { GARDENER_LEDGER } from "./declare-gardener-record";
import type { OperatorCommand } from "./declare-operator-command";
import { SHARD_JOB, ShardIdentitySchema } from "./declare-shard-run";
import type { ShardIdentity } from "./declare-shard-run";
import { formatOperatorHelp } from "./format-operator-usage";
import { STATE_DIRNAME } from "./name-ledger-folders";
import { DEFAULT_CONFIG_DIR } from "./name-operator-places";
import { addUtcDays } from "./name-utc-periods";
import { parseOperatorArguments } from "./parse-operator-arguments";
import { readLedgerDoor } from "./read-ledger-door";
import { recordGardenerShard } from "./record-gardener-shard";

/** One dry-run cleanup that found three artifacts and would take two, so the Gardener panel has one to draw. */
function fixtureRows(identity: ShardIdentity): readonly CollectionPruneRow[] {
  return [CollectionPruneRowSchema.parse({
    date: identity.today, task: "workflow-artifacts", run_id: identity.run_id, attempt: identity.attempt,
    job: SHARD_JOB, shard: identity.shard, until: addUtcDays(identity.today, -1), max_deletes_per_run: 2,
    dry_run: true, candidates_seen: 3, selected: 2, deleted: 2, bytes_freed: 512, stopped_because: "exhausted",
    duration_ms: 50, work_ended_at: `${identity.today}T08:12:00Z`,
  })];
}

/** Rows are written under `stateRoot`, which must be a folder named `state`. Returns the count. */
export async function writeFixtureRecords(
  input: Readonly<{ stateRoot: string; date: string; gitSha: string }>,
): Promise<number> {
  const stateRoot = resolve(input.stateRoot);
  // The shard writer files under `<checkout>/state`, so another folder name would be written beside itself.
  if (basename(stateRoot) !== STATE_DIRNAME) throw new Error(`the state root must be named ${STATE_DIRNAME}`);
  const identity = ShardIdentitySchema.parse({
    run_id: `${input.date}-1`, attempt: 1, shard: 0, revision: input.gitSha, today: input.date,
  });
  const rows = fixtureRows(identity);
  const files = await recordGardenerShard({
    repoRoot: dirname(stateRoot), door: await readLedgerDoor(DEFAULT_CONFIG_DIR, GARDENER_LEDGER), identity, rows,
  });
  if (files.length === 0) throw new Error(`the ${GARDENER_LEDGER} ledger takes no new rows, so no row was filed`);
  return rows.length;
}

const COMMAND: OperatorCommand = {
  name: "write-fixture-records", summary: "File one Gardener record row into a test site's ledger tree.",
  options: [
    { name: "state-root", type: "text", required: true, help: "The test tree's state folder." },
    { name: "date", type: "text", required: true, help: "The UTC day of the row." },
    { name: "git-sha", type: "text", required: true, help: "The commit the filed file names." },
  ],
};

if (import.meta.main) {
  const given = parseOperatorArguments(COMMAND, Bun.argv.slice(2));
  if (given === "help") process.stdout.write(formatOperatorHelp(COMMAND));
  else {
    const records = await writeFixtureRecords({
      stateRoot: given.texts.get("state-root")!, date: given.texts.get("date")!, gitSha: given.texts.get("git-sha")!,
    });
    process.stdout.write(`${JSON.stringify({ records })}\n`);
  }
}
