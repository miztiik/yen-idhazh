/** How does a workflow step publish one live snapshot, keep its report and name what it delivered? */
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { PUBLISH_LIVE_SNAPSHOT_PATH } from "./declare-api-paths";
import {
  LIVE_CONTRACT_VERSION, PublishLiveSnapshotRequestSchema, PublishLiveSnapshotResultSchema,
} from "./declare-live-contracts";
import { reportTaskFailure, requestLiveOperation } from "./request-live-operation";
import type { StepEnvironment } from "./request-live-operation";

export type PublishOptions = Readonly<{ resultFile?: string; dryRun?: boolean; today?: string }>;

export function readPublishRequest(env: StepEnvironment, options: PublishOptions) {
  const base = env.LIVE_RECORD_BASE?.trim() ?? "";
  const commit = env.LIVE_RECORD_COMMIT?.trim() ?? "";
  return PublishLiveSnapshotRequestSchema.parse({
    version: LIVE_CONTRACT_VERSION,
    today: options.today ?? null,
    dry_run: options.dryRun ?? false,
    record_file: env.LIVE_RECORD_FILE?.trim() || null,
    record_commit: base !== "" && commit !== "" ? { base, commit } : null,
  });
}

/** Writes the report for the record step, and prints the `key=` step output when the push can be reused. */
export async function runPublishLiveSnapshot(
  root: string, env: StepEnvironment, options: PublishOptions,
): Promise<string> {
  const result = await requestLiveOperation({
    root, env, path: PUBLISH_LIVE_SNAPSHOT_PATH, body: readPublishRequest(env, options),
    result: PublishLiveSnapshotResultSchema,
  });
  if (options.resultFile !== undefined) {
    const target = resolve(root, options.resultFile);
    await mkdir(dirname(target), { recursive: true });
    await writeAtomically(target, new TextEncoder().encode(`${JSON.stringify(result.snapshot)}\n`));
  }
  return result.key === null ? "" : `key=${result.key}\n`;
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      options: { "result-file": { type: "string" }, "dry-run": { type: "boolean" }, today: { type: "string" } },
    });
    process.stdout.write(await runPublishLiveSnapshot(process.cwd(), process.env, {
      ...(values["result-file"] === undefined ? {} : { resultFile: values["result-file"] }),
      ...(values["dry-run"] === undefined ? {} : { dryRun: values["dry-run"] }),
      ...(values.today === undefined ? {} : { today: values.today }),
    }));
  } catch (error) {
    reportTaskFailure(error);
    process.exitCode = 1;
  }
}
