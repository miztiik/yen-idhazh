/** Which trusted controls start one owned Gardener, and what does its readiness say? */
import { CommitShaSchema, DateStampSchema, RunIdSchema } from "@idhazh/common-contracts";
import { ApiHostStartupSchema, ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { z } from "zod";
import { GARDENER_LEASE_BYTES } from "./declare-gardener-protocol";

// What every role carries. Paths enter only here, as the private output folder `ApiHostStartupSchema`
// declares (relative to the checkout, POSIX separators), and never through a request body.
const EVERY_ROLE = {
  ...ApiHostStartupSchema.shape,
  group: z.literal("gardener"),
  nonce: z.uuid(),
  revision: CommitShaSchema.describe("The commit the checkout is at; the owner reads it from the runner."),
  today: DateStampSchema.describe("The wake's UTC day. The owner reads the clock once; the child never reads it to decide."),
};

// One member for each role the service can start as. A role whose route has no implementation yet is not
// listed, so a startup for it is refused here and not served half-built.
const PlanStartupSchema = z.strictObject({
  ...EVERY_ROLE,
  role: z.literal("plan"),
  writesAllowed: z.literal(false).describe("The plan job writes nothing to the repository or a remote; evidence of its own run stays in its private directory."),
  control: z.strictObject({
    run_id: RunIdSchema.describe("The control run id, `<UTC day>-<run id>`: the day it names dates the evidence, never the clock."),
  }).nullable().describe("Measure the plan under this control run id, or null when the runner has no machine runtime to measure with."),
});

const RunTasksStartupSchema = z.strictObject({
  ...EVERY_ROLE,
  role: z.literal("run-tasks"),
  writesAllowed: z.literal(true).describe("The shard job pushes the shard's record and the files its tasks changed to main."),
  run_id: RunIdSchema.describe("The wake's run id, `<UTC day>-<workflow run id>`, which the plan job minted and every record of the wake names. It is not `run.run_id`, the numeric run the server's own evidence names."),
});

// The append job names the evidence of the runs it appends by the control run id whether or not it measures itself, so the
// id is a field of its own and not part of the measurement. The folders it reads and stages in are fixed names under `directory`.
const PublishFingerprintsStartupSchema = z.strictObject({
  ...EVERY_ROLE,
  role: z.literal("publish-fingerprints"),
  writesAllowed: z.literal(true).describe("The append job lands control evidence on main, and writes nothing else to a remote."),
  run_id: RunIdSchema.describe("The control run id, `<UTC day>-<run id>`: it names the evidence of the run's other jobs, and the day it names is the only day this job may write."),
  measure: z.boolean().describe("Time the append under the machine listener and land what that leaves with it, or append without timing it."),
});

export const GardenerStartupSchema = z.discriminatedUnion("role", [PlanStartupSchema, RunTasksStartupSchema, PublishFingerprintsStartupSchema]);
export type GardenerStartup = z.infer<typeof GardenerStartupSchema>;
export type PlanStartup = Extract<GardenerStartup, { role: "plan" }>;
export type RunTasksStartup = Extract<GardenerStartup, { role: "run-tasks" }>;
export type PublishStartup = Extract<GardenerStartup, { role: "publish-fingerprints" }>;
// What the owner assembles, before it adds the one-time nonce and lease.
export type GardenerStartupDraft = GardenerStartup extends infer Member
  ? Member extends { nonce: string } ? Omit<Member, "nonce"> : never : never;

const LeaseSchema = z.hex().length(GARDENER_LEASE_BYTES * 2);
// The lease travels in the startup message and nowhere else, so the schema the child parses carries it and the
// startup the rest of the code sees does not.
export const GardenerListenerStartupSchema = z.discriminatedUnion("role", [
  PlanStartupSchema.safeExtend({ lease: LeaseSchema }),
  RunTasksStartupSchema.safeExtend({ lease: LeaseSchema }),
  PublishFingerprintsStartupSchema.safeExtend({ lease: LeaseSchema }),
]);

export function readGardenerApiIdentity(startup: Pick<GardenerStartup, "nonce" | "group" | "server">, pid: number) {
  return ApiReadySchema.parse({
    event: "typescript_api_ready",
    nonce: startup.nonce,
    pid,
    port: startup.server.port,
    group: startup.group,
    modules: enabledModules(startup.group),
    enabled: true,
  });
}
