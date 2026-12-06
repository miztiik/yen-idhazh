/** Name the only Council event and listener files a reporting job may seal or read. */
import { z } from "zod";
import { RunIdSchema, SlugSchema } from "@idhazh/common-contracts";
import { ArtifactFileSchema, COUNCIL_DIRECTORY, CouncilInvocationSchema } from "@idhazh/model-guardrails/prepared-contracts";
import { serverEvidenceFilename } from "@idhazh/serve-pipeline-apis/evidence";

export const ReportTenant = SlugSchema.max(128);
const ReportRun = RunIdSchema.max(64);
export const ReportInvocation = CouncilInvocationSchema.extend({ run_id: ReportRun });
export const MatrixCell = z.strictObject({
  tenant: ReportTenant, date: z.iso.date(), shard: z.int().nonnegative(), shards: z.int().positive(), runs_model: z.boolean(),
}).refine(cell => cell.shard < cell.shards);
const ReportWriter = z.discriminatedUnion("job", [
  z.strictObject({ job: z.literal("draw") }),
  z.strictObject({ job: z.literal("job_bounds") }),
  z.strictObject({ job: z.literal("save_council_results") }),
  z.strictObject({ job: z.literal("judge"), ...MatrixCell.shape }).refine(cell => cell.shard < cell.shards),
]);
export type ReportWriter = z.infer<typeof ReportWriter>;
export type ReportInvocation = z.infer<typeof ReportInvocation>;
export type MatrixCell = z.infer<typeof MatrixCell>;

const VERSION = "2026-12-06";
const FileSeal = z.strictObject({ size_bytes: ArtifactFileSchema.shape.size_bytes, sha256: ArtifactFileSchema.shape.sha256 });
export const ReportSeal = z.strictObject({
  version: z.literal(VERSION), invocation: ReportInvocation, writer: ReportWriter,
  events: FileSeal.nullable(), machine: FileSeal.nullable(),
}).meta({
  version: VERSION,
  changelog: [{ version: VERSION, change: "Bind saved Council reporting bytes to the producing workflow job." }],
  readCompatibility: "current_only; unsealed cross-job events and listener observations remain unavailable",
});
export type ReportSeal = z.infer<typeof ReportSeal>;
export const reportSealVersion = VERSION;
export const reportMachineFile = `reporting/${serverEvidenceFilename("machine")}`;
export const collectorEventFile = `${COUNCIL_DIRECTORY}/outgoing/collector/events/collector.jsonl`;
export const reportIncoming = `${COUNCIL_DIRECTORY}/incoming`;
const Decimal = z.string().regex(/^(0|[1-9]\d*)$/).max(16).transform(Number);
const PlatformRun = z.string().regex(/^[1-9]\d*$/).max(32);

export function reportInvocation(env: NodeJS.ProcessEnv) {
  const invocation = ReportInvocation.parse({
    run_id: env.COUNCIL_RUN_ID, attempt: Decimal.parse(env.GITHUB_RUN_ATTEMPT), git_sha: env.GITHUB_SHA,
  });
  const platform = PlatformRun.parse(env.GITHUB_RUN_ID);
  if (invocation.run_id.slice(11) !== platform
    || (env.COUNCIL_COMMIT !== undefined && env.COUNCIL_COMMIT !== invocation.git_sha)) {
    throw new Error("Council reporting identity does not match this workflow run");
  }
  return { invocation, platform, openedOn: z.iso.date().parse(invocation.run_id.slice(0, 10)) };
}

export function reportWriter(env: NodeJS.ProcessEnv): ReportWriter {
  return ReportWriter.parse(env.GITHUB_JOB === "judge" ? {
    job: "judge", tenant: env.COUNCIL_TENANT, date: env.COUNCIL_DATE,
    shard: Decimal.parse(env.COUNCIL_SHARD), shards: Decimal.parse(env.COUNCIL_SHARDS),
    runs_model: z.enum(["true", "false"]).parse(env.COUNCIL_RUNS_MODEL) === "true",
  } : { job: env.GITHUB_JOB });
}

export function reportSlots(writer: ReportWriter) {
  if (writer.job === "judge") {
    const slot = `${writer.tenant}/${writer.date}/${writer.shard}`;
    const name = `${writer.tenant}-${writer.date}-${writer.shard}`;
    return {
      outgoing: `${COUNCIL_DIRECTORY}/outgoing/shard-${name}`, artifact: `council-metrics-${name}`,
      events: `events/${slot}.jsonl`, seal: `reporting/shards/${slot}.json`,
    };
  }
  const phase = { draw: "planner", job_bounds: "job_bounds", save_council_results: "collector" }[writer.job];
  return {
    outgoing: `${COUNCIL_DIRECTORY}/outgoing/${phase}`, artifact: null,
    events: writer.job === "job_bounds" ? null : `events/${phase}.jsonl`, seal: `reporting/${phase}.json`,
  };
}
