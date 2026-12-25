/** How do one topic run's host fingerprint and performance rows reach their ledgers on main? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { landCompletedMainBatch, PushRetrySchema, SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import { loadHostFingerprintRegistration } from "@idhazh/host-probes/machine-telemetry";
import { loadTaskPerformanceRegistration } from "@idhazh/task-performance/api";
import { PIPELINE_NAME, readReceipts } from "./measure-topic-stage";

export async function recordTopicTelemetry(input: { root: string; directory: string; runId: string }) {
  const telemetryRoot = join(input.root, input.directory);
  const receipts = await readReceipts(join(telemetryRoot, "receipts.json"));
  if (receipts === null || receipts.files.length === 0) return null;
  const config = join(input.root, "config");
  const [host, performance] = await Promise.all([
    loadHostFingerprintRegistration(config), loadTaskPerformanceRegistration(join(config, "ledgers.json")),
  ]);
  const readConfig = async (name: string): Promise<unknown> => JSON.parse(await readFile(join(config, name), "utf8"));
  const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: input.root }).stdout.toString().trim();
  const writes = await Promise.all(receipts.files.map(async file => ({
    path: `state/${file.path}`,
    sha256: createHash("sha256").update(await readFile(join(telemetryRoot, "state", file.path))).digest("hex"),
    immutable: true,
    baseline: null,
  })));
  // Git may fetch the named ref, but must not lazily download unrelated blobs.
  process.env.GIT_NO_LAZY_FETCH = "1";
  return landCompletedMainBatch({
    authority: {
      write_permissions: [host, performance].map(ledger => `state/raw/${ledger.prefix.join("/")}`),
      delete_permissions: [],
      committer: SafePersistDataCommitterSchema.parse(await readConfig("data-delivery.json")),
      retry: PushRetrySchema.parse(await readConfig("push-retry.json")),
      task_key: PIPELINE_NAME,
    },
    request: {
      source_tip: head, writes, deletions: [],
      message: `${PIPELINE_NAME}: record run ${input.runId} on ${receipts.date} (${writes.length} telemetry files)`,
    },
  }, { repository: input.root, sourceRoot: telemetryRoot });
}

if (import.meta.main) {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { out: { type: "string" } } });
  const result = await recordTopicTelemetry({
    root: process.cwd(),
    directory: `${values.out ?? "backend/var/track-topics/run"}/telemetry`,
    runId: process.env.GITHUB_RUN_ID ?? "local",
  });
  process.stdout.write(`${JSON.stringify(result ?? { status: "no-receipts" })}\n`);
  if (result !== null && !["landed", "already-on-main", "no-changes"].includes(result.status)) process.exitCode = 1;
}
