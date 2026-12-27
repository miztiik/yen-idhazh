/** How do one narration run's fingerprint and task-performance rows reach their ledgers on main? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { landCompletedMainBatch, PushRetrySchema, SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import { loadHostFingerprintRegistration } from "@idhazh/host-probes/machine-telemetry";
import { loadTaskPerformanceRegistration } from "@idhazh/task-performance/api";
import { NarrationReceiptsSchema } from "./declare-narration-receipts";
import { PIPELINE_NAME } from "./measure-narration";

export async function recordNarrationTelemetry(input: { root: string; directory: string; runId: string }) {
  const source = resolve(input.root, input.directory);
  const receiptsFile = Bun.file(join(source, "receipts.json"));
  if (!(await receiptsFile.exists())) return null;
  const { date, files } = NarrationReceiptsSchema.parse(await receiptsFile.json());
  if (!files.length) return null;
  const config = join(input.root, "config");
  const ledgers = await Promise.all([
    loadHostFingerprintRegistration(config), loadTaskPerformanceRegistration(join(config, "ledgers.json")),
  ]);
  const readConfig = async (name: string): Promise<unknown> => JSON.parse(await readFile(join(config, name), "utf8"));
  const writes = await Promise.all(files.map(async file => ({
    path: `state/${file.path}`,
    sha256: createHash("sha256").update(await readFile(join(source, "state", file.path))).digest("hex"),
    immutable: true,
    baseline: null,
  })));
  const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: input.root }).stdout.toString().trim();
  // Git may fetch the named ref, but must not lazily download unrelated blobs.
  process.env.GIT_NO_LAZY_FETCH = "1";
  return landCompletedMainBatch({
    authority: {
      write_permissions: ledgers.map(ledger => `state/raw/${ledger.prefix.join("/")}`),
      delete_permissions: [],
      committer: SafePersistDataCommitterSchema.parse(await readConfig("data-delivery.json")),
      retry: PushRetrySchema.parse(await readConfig("push-retry.json")),
      task_key: PIPELINE_NAME,
    },
    request: {
      source_tip: head, writes, deletions: [],
      message: `${PIPELINE_NAME}: record run ${input.runId} on ${date} (${writes.length} ledger files)`,
    },
  }, { repository: input.root, sourceRoot: source });
}

if (import.meta.main) {
  const { values } = parseArgs({ args: Bun.argv.slice(2), options: { out: { type: "string" } } });
  const result = await recordNarrationTelemetry({
    root: process.cwd(),
    directory: `${values.out ?? "backend/var/narrate-digest/run"}/telemetry`,
    runId: process.env.GITHUB_RUN_ID ?? "local",
  });
  process.stdout.write(`${JSON.stringify(result ?? { status: "no-receipts" })}\n`);
  if (result !== null && !["landed", "already-on-main", "no-changes"].includes(result.status)) process.exitCode = 1;
}
