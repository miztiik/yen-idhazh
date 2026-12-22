/** What does the TypeScript landing do to one checkout, for the Python parity test to compare with the Python publisher's? */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TaskPolicySchema } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { z } from "zod";
import { landShardCommit, projectLanding, SHARD_LANDING_TASK_KEY } from "../src/land-shard-commit";
import { readLandingAuthority } from "../src/read-landing-authority";

// Run by backend/tests/gardener/test_landing_typescript_parity.py, and deleted with it when the Python publisher is.
const RequestSchema = z.strictObject({
  root: z.string(),
  revision: z.string(),
  today: z.string(),
  owns: z.array(z.string()),
  record: z.string(),
  written: z.array(z.string()),
  deleted: z.array(z.string()),
  attempts: z.int().min(1),
});

const request = RequestSchema.parse(JSON.parse(await Bun.stdin.text()));
const catalog = parseLedgerCatalog(JSON.parse(readFileSync(fileURLToPath(new URL("../../../config/ledgers.json", import.meta.url)), "utf8")));
const landed = await landShardCommit({
  root: request.root,
  revision: request.revision,
  today: request.today,
  tasks: [{
    name: "old",
    policy: TaskPolicySchema.parse({
      kind: "retention", lifecycle_status: "active", window: { unit: "days", value: 7 }, dry_run: false, max_deletes_per_run: null, owns: request.owns,
    }),
    ownedLedgers: [],
  }],
  catalog,
  record: request.record,
  written: request.written,
  deleted: request.deleted,
  // The commit listing held every file the shard deleted, as a shard's own listing does.
  listed: new Set(request.deleted),
  authority: await readLandingAuthority(request.root, { taskKey: SHARD_LANDING_TASK_KEY, maxPushes: request.attempts }),
});
process.stdout.write(JSON.stringify({ landed, ending: projectLanding(landed) }));
