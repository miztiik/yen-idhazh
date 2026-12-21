/** What private launch evidence can the outside observer receive from its supervisor? */
import { z } from "zod";
import { TaskCgroupSetupReasonSchema } from "@idhazh/common-contracts";

export const TASK_CGROUP_ENV = "IDHAZH_TASK_CGROUP";
const tokenPattern = /^(direct|hosted):(idhazh-task-[a-f0-9]{32}):(\d{1,20}):(\d{1,20})$/;
const token = z.string().regex(tokenPattern);
export const TaskCgroupSourceSchema = z.union([TaskCgroupSetupReasonSchema, z.literal("not_prepared"), token]);
export const TaskCgroupScopeSchema = z.strictObject({
  work: z.enum(["digest-work", "council-judge"]),
  source: TaskCgroupSourceSchema,
});
export type TaskCgroupSource = z.infer<typeof TaskCgroupSourceSchema>;
export type TaskCgroupScope = z.infer<typeof TaskCgroupScopeSchema>;
export type TaskCgroupWork = TaskCgroupScope["work"];

export function readTaskCgroupSource(value: string | undefined): TaskCgroupSource {
  const parsed = TaskCgroupSourceSchema.safeParse(value);
  return parsed.success ? parsed.data : value === undefined ? "not_prepared" : "setup_failed";
}

export function readCgroupToken(value: TaskCgroupSource) {
  const match = tokenPattern.exec(value);
  return match === null ? null : { hosted: match[1] === "hosted", name: match[2]!, stamp: `${match[3]}:${match[4]}` };
}
