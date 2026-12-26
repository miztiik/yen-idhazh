/** How do one topic run's host fingerprint, performance and topic-quality rows reach their ledgers on main? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { landCompletedMainBatch, PushRetrySchema, SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import { loadHostFingerprintRegistration } from "@idhazh/host-probes/machine-telemetry";
import { loadTaskPerformanceRegistration } from "@idhazh/task-performance/api";
import { loadQualityRegistration, persistQualityRow } from "./file-quality-row";
import { readQualityRow } from "./hold-quality-row";
import { PIPELINE_NAME, readReceipts } from "./measure-topic-stage";

export async function recordTopicTelemetry(input: { root: string; directory: string; runId: string; attempt: number }) {
  const telemetryRoot = join(input.root, input.directory);
  const [receipts, quality] = await Promise.all([
    readReceipts(join(telemetryRoot, "receipts.json")), readQualityRow(telemetryRoot),
  ]);
  if ((receipts?.files.length ?? 0) === 0 && quality === null) return null;
  const config = join(input.root, "config");
  const ledgers = await Promise.all([
    loadHostFingerprintRegistration(config), loadTaskPerformanceRegistration(join(config, "ledgers.json")),
    loadQualityRegistration(input.root),
  ]);
  const readConfig = async (name: string): Promise<unknown> => JSON.parse(await readFile(join(config, name), "utf8"));
  const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: input.root }).stdout.toString().trim();
  const qualityFiles = quality === null ? [] : await persistQualityRow({
    root: input.root, outputRoot: join(telemetryRoot, "state"), row: quality, attempt: input.attempt, revision: head,
  });
  const files = [...(receipts?.files ?? []), ...qualityFiles];
  const writes = await Promise.all(files.map(async file => ({
    path: `state/${file.path}`,
    sha256: createHash("sha256").update(await readFile(join(telemetryRoot, "state", file.path))).digest("hex"),
    immutable: true,
    baseline: null,
  })));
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
      message: `${PIPELINE_NAME}: record run ${input.runId} on ${receipts?.date ?? quality!.date} (${writes.length} ledger files)`,
    },
  }, { repository: input.root, sourceRoot: telemetryRoot });
}

if (import.meta.main) {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { out: { type: "string" } } });
  const result = await recordTopicTelemetry({
    root: process.cwd(),
    directory: `${values.out ?? "backend/var/track-topics/run"}/telemetry`,
    runId: process.env.GITHUB_RUN_ID ?? "local",
    attempt: Number(process.env.GITHUB_RUN_ATTEMPT ?? "1"),
  });
  process.stdout.write(`${JSON.stringify(result ?? { status: "no-receipts" })}\n`);
  if (result !== null && !["landed", "already-on-main", "no-changes"].includes(result.status)) process.exitCode = 1;
}
