/** How do one run's ledger row, page entry and runner readings reach main? */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { CompressionSchema, ThinklePageMonthSchema, ThinkleRunsRowContract } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { landCompletedMainBatch, PushRetrySchema, SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import { loadHostFingerprintRegistration } from "@idhazh/host-probes/machine-telemetry";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { loadTaskPerformanceRegistration } from "@idhazh/task-performance/api";
import { z } from "zod";
import {
  PIPELINE_NAME, RESULT_FILE, ThinkleRunResultSchema, type ThinkleRunResult,
} from "./declare-thinkle-contracts";
import { loadThinkleLedger } from "./read-thinkle-inputs";
import { addPageEntry, thinklePagePath } from "./write-thinkle-page-data";

const LedgerSettingsSchema = z.object({
  ledger: z.object({ format: z.literal("parquet"), compression_raw: CompressionSchema, compression_compact: CompressionSchema }),
});

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

/** The file's blob at the checked-out commit, or null when it has none. */
function baselineAt(root: string, path: string): { mode: "100644"; oid: string } | null {
  const listed = Bun.spawnSync(["git", "ls-tree", "HEAD", "--", path], { cwd: root });
  if (listed.exitCode !== 0) throw new Error(`Could not list ${path}`);
  const match = /^100644 blob ([0-9a-f]+)\t/.exec(listed.stdout.toString());
  return match === null ? null : { mode: "100644", oid: match[1]! };
}

export async function writeRunFiles(input: {
  root: string; outputRoot: string; result: ThinkleRunResult; attempt: number; revision: string;
}): Promise<{ ledgerFiles: string[]; pagePath: string | null }> {
  const { root, outputRoot, result } = input;
  const { row, entry } = result;
  const read = async (name: string) => JSON.parse(await readFile(join(root, "config", name), "utf8")) as unknown;
  const ledger = await loadThinkleLedger(root);
  const written = await persistLedger({
    ledger: "thinkle-runs", rowContract: ThinkleRunsRowContract, outputRoot: join(outputRoot, "state"),
    registryEntry: ledger,
    ledgerSettings: LedgerSettingsSchema.parse(await read("idhazh.json")).ledger,
    writerContext: {
      job: null, pipeline_name: PIPELINE_NAME, task_name: "record", shard: 0, run_id: row.run_id,
      attempt: input.attempt, producer: "thinkle.record", git_sha: input.revision,
    },
    period: { tier: "raw", covers: row.date },
    rows: [row],
  });
  const ledgerFiles = [...result.telemetry, ...written.files].map(file => `state/${file.path}`);
  if (entry === null) return { ledgerFiles, pagePath: null };
  const pagePath = thinklePagePath(entry.date);
  let held = null;
  try {
    held = ThinklePageMonthSchema.parse(JSON.parse(await readFile(join(root, pagePath), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await mkdir(dirname(join(outputRoot, pagePath)), { recursive: true });
  await writeFile(join(outputRoot, pagePath), `${JSON.stringify(addPageEntry(held, entry), null, 2)}\n`);
  return { ledgerFiles, pagePath };
}

async function recordThinkleRun(input: { root: string; directory: string; attempt: number }) {
  const { root, directory } = input;
  const result = ThinkleRunResultSchema.parse(JSON.parse(await readFile(join(directory, RESULT_FILE), "utf8")));
  const read = async (name: string) => JSON.parse(await readFile(join(root, "config", name), "utf8")) as unknown;
  const committer = SafePersistDataCommitterSchema.parse(await read("data-delivery.json"));
  const retry = PushRetrySchema.parse(await read("push-retry.json"));
  const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root }).stdout.toString().trim();
  // Git may fetch the named ref, but must not lazily download unrelated blobs.
  process.env.GIT_NO_LAZY_FETCH = "1";
  const { ledgerFiles, pagePath } = await writeRunFiles({
    root, outputRoot: directory, result, attempt: input.attempt, revision: head,
  });
  const contents = (path: string) => readFile(join(directory, path));
  const writes = await Promise.all(ledgerFiles.map(async path =>
    ({ path, sha256: sha256(await contents(path)), immutable: true, baseline: null })));
  const config = join(root, "config");
  const ledgers = (await Promise.all([
    loadThinkleLedger(root), loadHostFingerprintRegistration(config),
    loadTaskPerformanceRegistration(join(config, "ledgers.json")),
  ])).map(ledger => `state/raw/${ledger.prefix.join("/")}`);
  return landCompletedMainBatch({
    authority: {
      write_permissions: pagePath === null ? ledgers : [...ledgers, pagePath],
      delete_permissions: [], committer, retry, task_key: PIPELINE_NAME,
    },
    request: {
      source_tip: head,
      writes: pagePath === null ? writes : [...writes, {
        path: pagePath, sha256: sha256(await contents(pagePath)), immutable: false, baseline: baselineAt(root, pagePath),
      }],
      deletions: [],
      message: `${PIPELINE_NAME}: ${result.row.status} for ${result.row.date} (run ${result.row.run_id})`,
    },
  }, { repository: root, sourceRoot: directory });
}

if (import.meta.main) {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { out: { type: "string" } } });
  const root = process.cwd();
  const delivered = await recordThinkleRun({
    root,
    directory: join(root, values.out ?? "backend/var/thinkle/run"),
    attempt: Number(process.env.GITHUB_RUN_ATTEMPT ?? "1"),
  });
  writeLogLine(JSON.stringify(delivered));
  if (!["landed", "already-on-main", "no-changes"].includes(delivered.status)) process.exitCode = 1;
}
