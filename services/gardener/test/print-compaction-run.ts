/** What does one TypeScript compaction wake of each tree the Python parity test hands it come to: its pass, its events and what it would land? */
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { createRootContext, type TaskPolicy } from "@idhazh/common-contracts";
import { z } from "zod";
import { pathsForTask } from "../src/choose-period-inputs";
import type { GardenerTaskTables } from "../src/declare-gardener-tasks";
import type { Pass } from "../src/declare-task-pass";
import { FileListing } from "../src/list-task-files";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { readGardenerEventLine } from "../src/read-gardener-event";
import { readLedgerCatalog } from "../src/read-ledger-catalog";
import { COMPACTION_TASK } from "../src/run-compaction";
import { runShardTasks } from "../src/run-shard-tasks";

// Run by the compaction parity tests, backend/tests/gardener/tasks/test_compaction_*_typescript_parity.py, and deleted
// with them when the Python task is.
const CaseSchema = z.strictObject({
  name: z.string(),
  root: z.string(),
  task: z.string(),
  period_range: z.tuple([z.string(), z.string()]).nullable(),
  today: z.string(),
  run_id: z.string(),
  revision: z.string(),
  ended_at_ms: z.number(),
  // A partial checkout: the files the commit holds with their sizes, the folder they are fetched from and the byte budget.
  commit: z.strictObject({ source: z.string(), files: z.array(z.tuple([z.string(), z.number()])), budget_bytes: z.number() }).nullable(),
});
type Case = z.infer<typeof CaseSchema>;

const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

// A sparse checkout takes an entry whole and the files directly inside every folder above it.
function brings(entry: string, path: string): boolean {
  return path === entry || path.startsWith(`${entry}/`) || (folderOf(path) !== "" && entry.startsWith(`${folderOf(path)}/`));
}

async function commitListing(item: Case, commit: NonNullable<Case["commit"]>, policy: TaskPolicy): Promise<FileListing> {
  const under = (paths: readonly string[]): [string, number][] => (
    commit.files.filter(([path]) => paths.some(named => path === named || path.startsWith(`${named}/`)))
  );
  const paths = pathsForTask({ name: item.task, policy, today: item.today }, null, await readLedgerCatalog(join(item.root, "config")));
  return FileListing.fromCommit({
    repoRoot: item.root, folders: policy.owns, githubSizes: new Map(), budget: commit.budget_bytes, paths,
    entries: under(paths).map(([path, size]) => ({ path, blob: "1".repeat(40), size })),
    lister: async named => new Map(under(named)),
    widen: async entries => {
      for (const [path] of commit.files.filter(([held]) => entries.some(entry => brings(entry, held)))) {
        await cp(join(commit.source, ...path.split("/")), join(item.root, ...path.split("/")));
      }
    },
  });
}

const results = [];
for (const item of z.array(CaseSchema).parse(JSON.parse(await Bun.stdin.text()))) {
  const lines: string[] = [];
  const passes: Pass[] = [];
  let ticks = 0;
  // The real task, with each pass it returns kept: the finished event leaves out the collection and the range.
  const tables: GardenerTaskTables = {
    named: {},
    shared: {
      compaction: {
        ...COMPACTION_TASK,
        run: async (context, emit) => {
          const pass = await COMPACTION_TASK.run(context, emit);
          passes.push(pass);
          return pass;
        },
      },
    },
  };
  try {
    const declarations = await readGardenerDeclarations(join(item.root, "config"));
    const policy = declarations.tasks.get(item.task);
    if (policy === undefined) throw new Error(`no declaration is called ${item.task}`);
    const run = await runShardTasks({
      names: [item.task], repoRoot: item.root, declarations, committed: null, periodRange: item.period_range, tables,
      identity: { run_id: item.run_id, attempt: 1, shard: 0, revision: item.revision, today: item.today },
      events: { context: createRootContext(), write: line => lines.push(line) },
      clock: { now: () => item.ended_at_ms, elapsed: () => (ticks += 7) },
      ...(item.commit === null ? {} : { listing: await commitListing(item, item.commit, policy) }),
    });
    const events = lines.map(line => {
      const read = readGardenerEventLine(line);
      if (read.kind !== "event") throw new Error("a line the shard wrote is not an event the reader reads");
      const { severity, ...data } = read.event.data;
      return { type: read.event.type, severity, data };
    });
    results.push({ name: item.name, error: null, run, pass: passes[0] ?? null, events });
  } catch (error) {
    results.push({ name: item.name, error: error instanceof Error ? error.name : "unknown", run: null, pass: null, events: [] });
  }
}
process.stdout.write(JSON.stringify(results));
