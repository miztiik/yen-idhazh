/** Which known-answer tree cases does the judge plant, and what answer does each one expect? */
import { createHash } from "node:crypto";
import { z } from "zod";
import { SlugSchema } from "../schemas/primitives";
import { UtcDay } from "../similarity-judge/preparation";
import {
  encodeGrouping, groupByLabel, isOddTask, isVerdictTask, TreeJudgeTaskSchema, TreeSubjectRoleSchema,
  type TreeJudgeTask, type TreeSubjectRole,
} from "./declare-tree-judge";

export const MAX_PLANTED_TREE_CASES = 20;
const Line = z.string().max(1000).regex(/^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/, "one line of printable ASCII");

const PlantedReport = z.strictObject({
  role: TreeSubjectRoleSchema,
  headline: Line,
  summary: Line,
  day: UtcDay,
  /** The event and occurrence a block_grouping report belongs to. */
  event: z.int().positive().optional(),
  occurrence: z.int().positive().optional(),
});

const count = (roles: readonly TreeSubjectRole[], role: TreeSubjectRole) => roles.filter(held => held === role).length;
/** The tasks that ask about a named subject. */
const namesSubject = (task: TreeJudgeTask) => task === "name_coverage" || task === "pill_check";

/** Which roles and labels each task's planted case must carry to have one known answer. */
function holdsOneAnswer(task: TreeJudgeTask, roles: readonly TreeSubjectRole[], labelled: number): boolean {
  if (task === "same_occurrence" || task === "relation") return roles.join(",") === "first,second";
  if (task === "name_coverage") return roles.length === 1 && (roles[0] === "held_out" || roles[0] === "foil");
  if (task === "fact_check") return count(roles, "member") === roles.length;
  if (task === "pill_check") {
    return count(roles, "new_report") === 1 && count(roles, "member") === roles.length - 1 && roles.length >= 2;
  }
  if (task === "event_join") {
    return count(roles, "new_report") === 1 && count(roles, "founder") === 1 && count(roles, "newest") === roles.length - 2;
  }
  if (task === "duplicate_topic") {
    return count(roles, "group_a") >= 2 && count(roles, "group_b") >= 2
      && count(roles, "group_a") + count(roles, "group_b") === roles.length;
  }
  if (isOddTask(task)) return count(roles, "intruder") === 1 && count(roles, "member") === roles.length - 1 && roles.length >= 3;
  return count(roles, "block") === roles.length && labelled === roles.length && roles.length >= 2;
}

export const PlantedTreeCaseSchema = z.strictObject({
  id: SlugSchema,
  task: TreeJudgeTaskSchema,
  expected: z.enum(["YES", "NO"]).optional(),
  basis: z.string().regex(/^[\x20-\x7e]+$/),
  /** The topic name or event headline a name_coverage or pill_check case asks about. */
  topic_name: Line.optional(),
  /** The event answer a fact_check case asks about. */
  claim: Line.optional(),
  reports: z.array(PlantedReport).min(1).max(10),
}).superRefine((planted, ctx) => {
  const labelled = planted.reports.filter(report => report.event !== undefined && report.occurrence !== undefined).length;
  if (!holdsOneAnswer(planted.task, planted.reports.map(report => report.role), labelled)) {
    ctx.addIssue({ code: "custom", message: `A planted ${planted.task} case needs that task's roles`, path: ["reports"] });
  }
  if ((planted.expected !== undefined) !== isVerdictTask(planted.task)) {
    ctx.addIssue({ code: "custom", message: "Only a yes-or-no task states its expected verdict", path: ["expected"] });
  }
  if ((planted.topic_name !== undefined) !== namesSubject(planted.task)) {
    ctx.addIssue({ code: "custom", message: "Only a name_coverage or pill_check case names a subject", path: ["topic_name"] });
  }
  if ((planted.claim !== undefined) !== (planted.task === "fact_check")) {
    ctx.addIssue({ code: "custom", message: "Only a fact_check case claims an answer", path: ["claim"] });
  }
});
export type PlantedTreeCaseDeclaration = z.infer<typeof PlantedTreeCaseSchema>;

export type PlantedTreeSubject = z.infer<typeof PlantedReport> & { story_key: string };
export type PlantedTreeCase = {
  case_id: string;
  task: TreeJudgeTask;
  /** Spelled as the judge's answer to this task is spelled. */
  expected: string;
  topic_name: string | null;
  claim: string | null;
  subjects: PlantedTreeSubject[];
};

/** Each declared case with stand-in story keys, so its answer reads like any judged answer. */
export function listPlantedTreeCases(declared: readonly PlantedTreeCaseDeclaration[]): PlantedTreeCase[] {
  return declared.map(planted => {
    const case_id = `planted-${planted.id}`;
    const subjects = planted.reports.map((report, index) => ({
      ...report, story_key: createHash("sha256").update(`${case_id}/${index}`).digest("hex"),
    }));
    const keys = subjects.map(subject => subject.story_key);
    const expected = planted.expected ?? (isOddTask(planted.task)
      ? subjects.find(subject => subject.role === "intruder")!.story_key
      : encodeGrouping({
        events: groupByLabel(keys, (_, index) => String(subjects[index]!.event)),
        occurrences: groupByLabel(keys, (_, index) => `${subjects[index]!.event}/${subjects[index]!.occurrence}`),
      }));
    return {
      case_id, task: planted.task, expected, topic_name: planted.topic_name ?? null, claim: planted.claim ?? null,
      subjects,
    };
  });
}
