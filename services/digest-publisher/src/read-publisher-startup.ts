/** Which trusted controls start the owned digest Publisher listener? */
import { z } from "zod";
import { CommitShaSchema } from "@idhazh/common-contracts";
import { DeliveryPathSchema } from "@idhazh/data-delivery";
import { ApiHostStartupSchema, ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { PUBLISHER_LEASE_BYTES } from "./declare-publisher-contracts";

export const PublisherStartupSchema = z.strictObject({
  ...ApiHostStartupSchema.shape,
  group: z.literal("digest-publisher"),
  nonce: z.uuid(),
  directory: DeliveryPathSchema,
  workspace: DeliveryPathSchema,
  revision: CommitShaSchema,
  job: z.literal("assemble"),
  runner: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
  writesAllowed: z.boolean(),
  actions: z.strictObject({
    serverUrl: z.string().min(1),
    repository: z.string().min(1),
    defaultBranch: z.string().min(1).optional(),
  }).optional(),
  current: z.strictObject({
    selectionPath: z.string().min(1),
    artifactRoot: z.string().min(1),
    dispatchCount: z.int().positive(),
  }).optional(),
}).refine(value => /^[1-9][0-9]*$/.test(value.run.run_id), {
  path: ["run", "run_id"], message: "Publisher execution must identify a trusted run",
});
export type PublisherStartup = z.infer<typeof PublisherStartupSchema>;
export const PublisherListenerStartupSchema = PublisherStartupSchema.safeExtend({
  lease: z.hex().length(PUBLISHER_LEASE_BYTES * 2),
});

export function readPublisherApiIdentity(startup: PublisherStartup, pid: number) {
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
