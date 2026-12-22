/** What does the TypeScript shard library say for each garden the Python parity test hands it: the run it hands back, and every event it said? */
import { join } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import { z } from "zod";
import { GARDENER_TASKS } from "../src/declare-gardener-tasks";
import type { GardenerTaskTables } from "../src/declare-gardener-tasks";
import { createPass } from "../src/declare-task-pass";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { readGardenerEventLine } from "../src/read-gardener-event";
import { runShardTasks } from "../src/run-shard-tasks";
import { FIXTURE_TASKS } from "./build-fixture-tasks";

// Run by backend/tests/gardener/test_shard_runner_typescript_parity.py, and deleted with it when the Python runner is.
const CasesSchema = z.array(z.strictObject({
  name: z.string(),
  root: z.string(),
  names: z.array(z.string()),
  tables: z.enum(["retention", "fixtures", "collection"]),
  period_range: z.tuple([z.string(), z.string()]).nullable(),
  today: z.string(),
  run_id: z.string(),
  revision: z.string(),
  ended_at_ms: z.number(),
}));

// The collection task needs the network, so a case that runs one hands in a task of its own, the twin of the module
// the Python test writes: it takes the same two ids and stops at the same ceiling, whichever collection it serves.
const COLLECTION_STAND_IN: GardenerTaskTables = {
  named: {},
  shared: {
    collection: {
      kind: "collection", ownedLedgers: [],
      run: async context => createPass({
        collection: context.policy.kind === "collection" ? context.policy.collection : "none", since: null, until: "2027-11-01", ceiling: 2,
        dry_run: context.policy.dry_run, seen: 5, selected: 3, taken: ["111", "112"], bytes_freed: 4096, stopped_because: "ceiling", resume_from: "113",
        pages_read: 4,
      }),
    },
  },
};
const TABLES = { retention: GARDENER_TASKS, fixtures: FIXTURE_TASKS, collection: COLLECTION_STAND_IN } as const;

const results = [];
for (const item of CasesSchema.parse(JSON.parse(await Bun.stdin.text()))) {
  const lines: string[] = [];
  let ticks = 0;
  try {
    const run = await runShardTasks({
      names: item.names, repoRoot: item.root, declarations: await readGardenerDeclarations(join(item.root, "config")),
      identity: { run_id: item.run_id, attempt: 1, shard: 0, revision: item.revision, today: item.today },
      events: { context: createRootContext(), write: line => lines.push(line) }, committed: null, periodRange: item.period_range,
      tables: TABLES[item.tables], clock: { now: () => item.ended_at_ms, elapsed: () => (ticks += 7) },
    });
    const events = lines.map(line => {
      const read = readGardenerEventLine(line);
      if (read.kind !== "event") throw new Error("a line the shard wrote is not an event the reader reads");
      const { severity, ...data } = read.event.data;
      return { type: read.event.type, severity, data };
    });
    results.push({ name: item.name, error: null, run, events });
  } catch (error) {
    results.push({ name: item.name, error: error instanceof Error ? error.name : "unknown", run: null, events: [] });
  }
}
process.stdout.write(JSON.stringify(results));
