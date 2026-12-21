import { expect, test } from "bun:test";
import { copyFile, readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOST_HARDWARE_VERSION, HostHardwareRowSchema } from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { loadHostFingerprintRegistration } from "@idhazh/host-probes/machine-telemetry";
import { hostParquet, hostScope, readHostRun, readHostScope, verifyHostOutput } from "../host-ledger";
import { repoRoot } from "../load-settings";

const env = {
  ILLUSTRATOR_ACCOUNTING_DAY: "2026-12-07", GITHUB_RUN_ID: "222", GITHUB_RUN_ATTEMPT: "2",
  GITHUB_SHA: "a".repeat(40), GITHUB_JOB: "render", HOST_MODEL_ID: "animagine-xl",
};

test("one ledger run retains separate model workers without changing the actual GitHub job", () => {
  const run = readHostRun(env);
  const render = readHostScope(env);
  const peer = hostScope(run, "render", "flux-klein");
  const report = hostScope(run, "report");
  expect(render.writer).toMatchObject({
    run_id: "2026-12-07-222", attempt: 2, job: "render", task_name: "render-animagine-xl",
  });
  expect(peer.writer.task_name).not.toBe(render.writer.task_name);
  expect(report.writer.run_id).toBe(render.writer.run_id);
  expect(new Set([render.artifact, peer.artifact, report.artifact]).size).toBe(3);
  expect(() => readHostScope({ ...env, HOST_MODEL_ID: "../other" })).toThrow();
});

test("host publication admits the original native Parquet and rejects another model or attempt", async () => {
  const scope = readHostScope(env);
  const config = join(repoRoot, "config");
  const registration = await loadHostFingerprintRegistration(config);
  const writer = scope.writer;
  const row = HostHardwareRowSchema.parse({
    version: HOST_HARDWARE_VERSION, date: scope.date, run_id: writer.run_id, job: writer.job,
    pipeline_name: writer.pipeline_name, task_name: writer.task_name, shard: writer.shard,
  });
  const root = await mkdtemp(join(tmpdir(), "illustrator-host-ledger-"));
  try {
    const result = await persistLedger({
      ledger: "host-fingerprint", rowContract: { schema: HostHardwareRowSchema, schemaVersion: HOST_HARDWARE_VERSION },
      period: { tier: "raw", covers: scope.date }, rows: [row], writerContext: writer,
      registryEntry: registration, outputRoot: root,
      ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
    });
    if (result.status !== "written" || !result.files[0]) throw new Error("Expected native Parquet");
    const [file] = result.files;
    const output = { status: "written", row, unavailable: {}, files: [file] };
    const verified = await verifyHostOutput(output, root, scope, registration);
    expect(verified.file.target_path).toBe(`state/${file.path}`);
    expect(verified.bytes.equals(await readFile(join(root, file.path)))).toBe(true);
    await copyFile(join(root, file.path), join(root, hostParquet));
    expect((await verifyHostOutput(output, root, scope, registration, true)).file).toEqual(verified.file);
    const otherModel = readHostScope({ ...env, HOST_MODEL_ID: "flux-klein" });
    const otherAttempt = readHostScope({ ...env, GITHUB_RUN_ATTEMPT: "3" });
    await expect(verifyHostOutput(output, root, otherModel, registration)).rejects.toThrow("original capture");
    await expect(verifyHostOutput(output, root, otherAttempt, registration)).rejects.toThrow("original capture");
  } finally {
    await rm(root, { recursive: true });
  }
});
