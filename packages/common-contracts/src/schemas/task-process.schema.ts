/** What can a task retain about each separately observed process? */
import { z } from "zod";
import { CountSchema, NonNegativeSchema } from "./primitives";

// Protocol bound: one task retains at most this many process instances.
export const MAX_TASK_PROCESSES = 16;
export const TaskProcessSlotSchema = z.strictObject({
  role: z.string().max(48).regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/),
  slot: CountSchema.max(MAX_TASK_PROCESSES - 1),
});
export type TaskProcessSlot = z.infer<typeof TaskProcessSlotSchema>;
export const taskProcessSlotKey = ({ role, slot }: TaskProcessSlot) => `${role}:${slot}`;
export const TaskProcessReadingSchema = TaskProcessSlotSchema.extend({
  cpu_time_ms: NonNegativeSchema.nullable().default(null),
  rss_peak_sampled_kib: CountSchema.nullable().default(null),
});
export const TaskProcessReadingsSchema = z.array(TaskProcessReadingSchema).min(1).max(MAX_TASK_PROCESSES)
  .refine(rows => new Set(rows.map(taskProcessSlotKey)).size === rows.length, "Process slots must be distinct");
export const TaskProcessCoverageSchema = z.enum(["complete", "partial"]);
export type TaskProcessReading = z.infer<typeof TaskProcessReadingSchema>;
