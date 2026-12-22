/** Which trusted controls start one owned Gardener, and what does its readiness say? */
import { CommitShaSchema, DateStampSchema } from "@idhazh/common-contracts";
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
  writesAllowed: z.literal(false).describe("The plan job writes nothing."),
});

export const GardenerStartupSchema = z.discriminatedUnion("role", [PlanStartupSchema]);
export type GardenerStartup = z.infer<typeof GardenerStartupSchema>;
// What the owner assembles, before it adds the one-time nonce and lease.
export type GardenerStartupDraft = GardenerStartup extends infer Member
  ? Member extends { nonce: string } ? Omit<Member, "nonce"> : never : never;

const LeaseSchema = z.hex().length(GARDENER_LEASE_BYTES * 2);
// The lease travels in the startup message and nowhere else, so the schema the child parses carries it and the
// startup the rest of the code sees does not.
export const GardenerListenerStartupSchema = z.discriminatedUnion("role", [
  PlanStartupSchema.safeExtend({ lease: LeaseSchema }),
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
