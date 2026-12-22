/** What do the TypeScript collection task's pass, events and calls say for each case the Python parity test hands it, over the same recorded GitHub answers and the same record? */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TaskPolicySchema } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { z } from "zod";
import { createCollectionPruneTask } from "../src/create-collection-prune-task";
import { PruneInterruptedError } from "../src/declare-task-pass";
import type { Pass } from "../src/declare-task-pass";
import { ENVIRONMENT, serveGithub } from "./build-github-replies";
import { buildTaskContext } from "./build-task-context";
import { recordGardenerEvents } from "./record-gardener-events";

// Run by backend/tests/gardener/test_collection_task_typescript_parity.py, and deleted with it when the Python task is.
const CasesSchema = z.array(z.strictObject({
  name: z.string(),
  root: z.string(),
  collection: z.enum(["workflow-artifacts", "workflow-runs"]),
  changes: z.record(z.string(), z.json()),
  today: z.string(),
  answers: z.record(z.string(), z.json()),
  refusing: z.record(z.string(), z.number()),
}));

const CONFIG = fileURLToPath(new URL("../../../config", import.meta.url));
const catalog = parseLedgerCatalog(JSON.parse(readFileSync(`${CONFIG}/ledgers.json`, "utf8")));

// The cells of a pass the Python pass carries too, in the words the Python test compares them in.
const passOf = (pass: Pass) => ({
  collection: pass.collection, since: pass.since, until: pass.until, ceiling: pass.ceiling, dry_run: pass.dry_run, seen: pass.seen,
  selected: pass.selected, taken: pass.taken, written: pass.written, bytes_freed: pass.bytes_freed, stopped_because: pass.stopped_because,
  resume_from: pass.resume_from, appended: pass.appended, handled_through: pass.handled_through, fault: pass.fault, recovered: pass.recovered,
  pages_read: pass.pages_read,
});

const results = [];
for (const { name, root, collection, changes, today, answers, refusing } of CasesSchema.parse(JSON.parse(await Bun.stdin.text()))) {
  const committed = JSON.parse(readFileSync(`${CONFIG}/gardener/${collection}.json`, "utf8")) as Record<string, unknown>;
  const policy = TaskPolicySchema.parse({ ...committed, ...changes });
  const github = serveGithub({ answers, refusing });
  const { emit, events } = recordGardenerEvents();
  const context = await buildTaskContext(root, [...policy.owns, ...policy.reads], [], { policy, today });
  let pass: Pass;
  let error: string | null = null;
  try {
    pass = await createCollectionPruneTask({ emit, catalog, env: ENVIRONMENT, run: github.run })(context);
  } catch (failure) {
    if (!(failure instanceof PruneInterruptedError)) throw failure;
    pass = failure.so_far;
    error = "interrupted";
  }
  results.push({
    name, error, pass: passOf(pass), read: github.read, removed: github.removed,
    events: events().map(event => {
      const { severity, ...data } = event.data;
      return { type: event.type, severity, data };
    }),
  });
}
process.stdout.write(JSON.stringify(results));
