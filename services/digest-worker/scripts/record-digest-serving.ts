/** File the owned model's already captured serving measurement. */
import { join } from "node:path";
import { WriterIdentitySchema } from "@idhazh/common-contracts";
import { DigestSelectionEvidenceSchema } from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { PersistedLedgerFileSchema } from "@idhazh/ledger-file-writer";
import { TASK_PERFORMANCE_PRODUCER, verifyTaskPerformanceReceipt } from "@idhazh/task-performance/api";
import { z } from "zod";
import { resolveDigestMachineBinding } from "../src/open-digest-machine";
import { readDigestWorkSelection, digestWorkTraceContext } from "../src/read-digest-work-selection";
import { createDigestMachine } from "../src/record-digest-performance";
import { recordDigestServing } from "../src/record-digest-serving";
import { resolveDigestPerformanceDirectory } from "../src/resolve-digest-performance-directory";
import { retainDigestPerformanceFile } from "../src/retain-digest-performance";

const LaunchSchema = z.strictObject({
  root: z.string().min(1),
  selectedArticlesPath: z.string().min(1),
  itemsDirectory: z.string().min(1),
  performanceDirectory: z.string().min(1),
  expectedModelId: z.string().min(1),
  dispatchCount: z.int().positive(),
  shard: z.int().nonnegative(),
  writer: WriterIdentitySchema,
  plan: DigestSelectionEvidenceSchema.optional(),
  hostReceipt: PersistedLedgerFileSchema.optional(),
});

export async function recordDigestServingLaunch(
  value: unknown,
  capture: Parameters<typeof recordDigestServing>[0]["capture"] | null,
  options: {
    env?: NodeJS.ProcessEnv;
    dispatch?: (request: Request) => Promise<Response>;
  } = {},
) {
  const launch = LaunchSchema.parse(value);
  const selection = await readDigestWorkSelection(launch);
  if (launch.shard >= launch.dispatchCount || launch.writer.shard !== launch.shard) {
    throw new Error("Digest serving launch differs from the selected Work shard");
  }
  const performanceDirectory = await resolveDigestPerformanceDirectory(
    launch.itemsDirectory, launch.performanceDirectory,
  );
  if (capture === null) {
    writeEventLine({ event: "digest_serving_unavailable", reason: "capture_unavailable" });
    return { status: "unavailable" as const, performance_source_root: "performance", completed_files: [] };
  }
  if (capture.subjectId !== launch.expectedModelId) {
    throw new Error("Digest serving capture describes a different model");
  }
  const binding = await resolveDigestMachineBinding({
    ...launch, selection, env: options.env ?? process.env,
  });
  const machine = await createDigestMachine({
    origin: binding.expectedOrigin, stateRoot: binding.stateRoot,
    registryPath: join(binding.configRoot, "ledgers.json"), timeoutMs: binding.timeoutMs,
    maxResponseBytes: binding.maxResponseBytes, context: digestWorkTraceContext(launch.plan), execution: binding.execution,
    date: selection.date,
    ...(launch.hostReceipt === undefined ? {} : {
      opening: { receipt: launch.hostReceipt, execution: binding.hostExecution, configRoot: binding.configRoot },
    }),
    ...(options.dispatch === undefined ? {} : { dispatch: options.dispatch }),
  });
  const result = await recordDigestServing({ machine, capture });
  if (result === undefined) throw new Error("Digest serving capture has no supported observations");
  if (result.status !== "written") {
    writeEventLine({ event: "digest_serving_unavailable", reason: result.reason });
    return { status: result.status, performance_source_root: "performance", completed_files: [] };
  }
  const receipt = result.files[0];
  if (receipt === undefined) throw new Error("Digest serving record omitted its completed file");
  const writer = {
    run_id: binding.execution.run_id, attempt: binding.execution.attempt,
    pipeline_name: binding.execution.pipeline_name, task_name: "serve-summarizer",
    shard: binding.execution.shard, git_sha: binding.execution.git_sha,
  };
  const retained = await retainDigestPerformanceFile({
    stateRoot: binding.stateRoot, outputRoot: performanceDirectory, receipt,
    verify: outputRoot => verifyTaskPerformanceReceipt({
      outputRoot, registryPath: join(binding.configRoot, "ledgers.json"),
      writer, row: result.row, receipt,
    }),
  });
  return {
    status: "written" as const, performance_source_root: "performance",
    completed_files: [{
      ...retained, writer: { ...writer, job: null, producer: TASK_PERFORMANCE_PRODUCER },
      date: selection.date, shard: launch.shard,
    }],
  };
}
