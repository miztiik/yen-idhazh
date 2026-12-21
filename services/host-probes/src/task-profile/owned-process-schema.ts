/** Which launcher-supplied identities can a task profile observe? */
import { z } from "zod";
import { MAX_TASK_PROCESSES, TaskProcessSlotSchema, taskProcessSlotKey } from "@idhazh/common-contracts";

export const OwnedProcessSchema = z.strictObject({
  pid: z.int().positive(),
  start_ticks: z.string().regex(/^(?:0|[1-9]\d*)$/).max(20),
});
export type OwnedProcess = z.infer<typeof OwnedProcessSchema>;
export const processPinKey = ({ pid, start_ticks }: OwnedProcess) => `${pid}:${start_ticks}`;
const ProcessEntrySchema = TaskProcessSlotSchema.extend({ pin: OwnedProcessSchema.nullable() });
export const OwnedProcessInventorySchema = z.strictObject({
  processes: z.array(ProcessEntrySchema).min(1).max(MAX_TASK_PROCESSES).superRefine((entries, ctx) => {
    const pins = entries.flatMap(({ pin }) => pin === null ? [] : [processPinKey(pin)]);
    if (new Set(pins).size !== pins.length || new Set(entries.map(taskProcessSlotKey)).size !== entries.length) {
      ctx.addIssue({ code: "custom", message: "Owned process pins and slots must be distinct" });
    }
  }),
  incomplete: z.boolean().optional(),
  accept_late: z.literal(true).optional(),
});
export const LateProcessSchema = ProcessEntrySchema.extend({ role: z.literal("text-analysis-worker") });
export const ProcessRegistrationSchema = z.enum(["registered", "overflow", "conflict", "closed"]);
export type OwnedProcessInventory = z.infer<typeof OwnedProcessInventorySchema>;
export type LateProcess = z.infer<typeof LateProcessSchema>;
export type ProcessRegistration = z.infer<typeof ProcessRegistrationSchema>;
