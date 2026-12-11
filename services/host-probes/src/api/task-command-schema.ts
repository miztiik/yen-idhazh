/** Which body-free commands start and stop one transient task profile? */
import { z } from "zod";
import { OperationMetadataSchema } from "@idhazh/common-contracts/schemas/operation-metadata";
import { CacheCountersSchema, CacheCountersStartSchema } from "../cache-probe/cache-schema";
import {
  ItemWindowProfileSchema, OwnedProcessSchema, TASK_PROFILE_VERSION, TaskEndReasonSchema, TaskIdentitySchema,
  TaskOutcomeSchema, TaskProfileSchema,
} from "../task-profile/profile-schema";
import { ITEM_WINDOW_VERSION, ItemHeartbeatSecondsSchema } from "../task-profile/item-window-schema";
import { LateProcessSchema, OwnedProcessInventorySchema, ProcessRegistrationSchema } from "../task-profile/owned-process-schema";

export { OwnedProcessInventorySchema } from "../task-profile/owned-process-schema";
export type { OwnedProcessInventory } from "../task-profile/owned-process-schema";
const StartProfileSchema = z.strictObject({
  identity: TaskIdentitySchema, target: OwnedProcessSchema, server: OwnedProcessSchema.optional(),
});
export const StartTaskProfileSchema = StartProfileSchema.extend({
  inventory: OwnedProcessInventorySchema.optional(),
  measure_task_cgroup: z.literal(true).optional(),
});
export const RegisterTaskProcessSchema = z.strictObject({ handle: z.uuid(), process: LateProcessSchema });
export const RegisterTaskProcessResponseSchema = z.strictObject({ status: ProcessRegistrationSchema });
export const StopTaskProfileSchema = z.strictObject({ handle: z.uuid(), outcome: TaskOutcomeSchema });
const DisabledSchema = z.strictObject({ status: z.literal("disabled"), reason: z.literal("configured_off") });
export const StartTaskProfileResponseSchema = z.union([
  DisabledSchema,
  OperationMetadataSchema.safeExtend({
    status: z.literal("started"), handle: z.uuid(), expires_at: z.iso.datetime(), target: OwnedProcessSchema,
    cache_counters: CacheCountersStartSchema.nullable().default(null),
  }),
]).meta({
  version: TASK_PROFILE_VERSION,
  readCompatibility: "current_only",
  changelog: [
    { version: TASK_PROFILE_VERSION, change: "Return the allocated profile operation with its live resource handle." },
  ],
});
export const StopTaskProfileResponseSchema = z.union([
  DisabledSchema,
  z.strictObject({
    status: z.literal("stopped"), handle: z.uuid(), end_reason: TaskEndReasonSchema, profile: TaskProfileSchema,
    cache_counters: CacheCountersSchema.nullable().default(null),
  }),
]);
export const StartItemWindowSchema = StartProfileSchema.extend({
  waiting_heartbeat_seconds: ItemHeartbeatSecondsSchema,
  memory_profiling_enabled: z.literal(false).optional(),
});
export const StartItemWindowResponseSchema = z.union([
  DisabledSchema,
  OperationMetadataSchema.safeExtend({
    status: z.literal("started"), handle: z.uuid(), expires_at: z.iso.datetime(), version: z.literal(ITEM_WINDOW_VERSION),
  }),
]);
export const StopItemWindowResponseSchema = z.union([
  DisabledSchema,
  z.strictObject({
    status: z.literal("stopped"), handle: z.uuid(), end_reason: TaskEndReasonSchema, profile: ItemWindowProfileSchema,
  }),
]);
export type StartTaskProfile = z.infer<typeof StartTaskProfileSchema>;
export type RegisterTaskProcess = z.infer<typeof RegisterTaskProcessSchema>;
export type StartItemWindow = z.infer<typeof StartItemWindowSchema>;
export type StopTaskProfile = z.infer<typeof StopTaskProfileSchema>;
export type StartTaskProfileResponse = z.infer<typeof StartTaskProfileResponseSchema>;
export type StopTaskProfileResponse = z.infer<typeof StopTaskProfileResponseSchema>;
export type StartProfileResponse = StartTaskProfileResponse | z.infer<typeof StartItemWindowResponseSchema>;
export type StopProfileResponse = StopTaskProfileResponse | z.infer<typeof StopItemWindowResponseSchema>;
