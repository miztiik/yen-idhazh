/** How does each topic-tree question read to the model, both ways round, and what answer does a reply give? */
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  encodeGrouping, groupByLabel, isOddTask, isVerdictTask, TreeVerdictSchema,
  type TreeJudgeTask, type TreeSubjectRole,
} from "@idhazh/common-contracts";
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import { VERDICT_JSON_SCHEMA } from "./read-chat-verdict";

export type TreeSubjectText = {
  story_key: string; role: TreeSubjectRole; day: string; headline: string; summary: string;
};
/** One reading: the user turn and, for numbered questions, the story key behind each number. */
export type TreeQuestion = { user: string; keys: string[] };

const HEADLINE_TASKS: readonly TreeJudgeTask[] = ["odd_event", "duplicate_topic", "name_coverage"];

function block(subject: TreeSubjectText, task: TreeJudgeTask): string {
  if (HEADLINE_TASKS.includes(task)) return untrustedBlock(subject.headline);
  return `Published ${subject.day}:\n${untrustedBlock(`${subject.headline}\n${subject.summary}`)}`;
}

/** A shuffle that differs by reading and by case, and repeats exactly on a re-run. */
function shuffle(caseId: string, reading: number, subjects: readonly TreeSubjectText[]): TreeSubjectText[] {
  const rank = (subject: TreeSubjectText) =>
    createHash("sha256").update(`${caseId}|${reading}|${subject.story_key}`).digest("hex");
  return [...subjects].sort((a, b) => rank(a).localeCompare(rank(b)));
}

/** Rotate until the second reading moves what the first one placed: the intruder, or the whole order. */
function reshuffle(first: readonly TreeSubjectText[], second: TreeSubjectText[], odd: boolean): TreeSubjectText[] {
  const unmoved = (order: readonly TreeSubjectText[]) => odd
    ? order.findIndex(subject => subject.role === "intruder") === first.findIndex(subject => subject.role === "intruder")
    : order.every((subject, index) => subject.story_key === first[index]!.story_key);
  let order = second;
  for (let turn = 0; turn < order.length && unmoved(order); turn++) order = [...order.slice(1), order[0]!];
  return order;
}

const numbered = (subjects: readonly TreeSubjectText[], task: TreeJudgeTask) =>
  subjects.map((subject, index) => `${index + 1}.\n${block(subject, task)}`).join("\n\n");

function userTurn(
  task: TreeJudgeTask, subjects: readonly TreeSubjectText[], swapped: boolean, topicName: string | null,
  claim: string | null,
): string {
  const role = (name: TreeSubjectRole) => subjects.filter(subject => subject.role === name);
  if (task === "name_coverage") {
    // The name is model output drawn from strangers' pages, so it is fenced like any story text.
    const parts = [`Topic name:\n${untrustedBlock(topicName!)}`, `Headline:\n${block(subjects[0]!, task)}`];
    return (swapped ? parts.reverse() : parts).join("\n\n");
  }
  if (task === "pill_check") {
    // The name is model output or a stranger's headline, so it is fenced too.
    const others = (swapped ? [...role("member")].reverse() : role("member"))
      .map(subject => untrustedBlock(subject.headline)).join("\n");
    const parts = [
      `Subject name:\n${untrustedBlock(topicName!)}\n\nOther headlines of the subject:\n${others}`,
      `Report:\n${block(role("new_report")[0]!, task)}`,
    ];
    return (swapped ? parts.reverse() : parts).join("\n\n");
  }
  if (task === "fact_check") {
    // The answer is read from strangers' pages or written by a model, so it is fenced too.
    const reports = (swapped ? [...subjects].reverse() : subjects).map(subject => block(subject, task)).join("\n\n");
    const parts = [`Answer:\n${untrustedBlock(claim!)}`, `Reports:\n${reports}`];
    return (swapped ? parts.reverse() : parts).join("\n\n");
  }
  if (task === "same_occurrence" || task === "relation") {
    const [first, second] = [role("first")[0]!, role("second")[0]!];
    const [left, right] = swapped ? [second, first] : [first, second];
    return `First:\n${block(left, task)}\n\nSecond:\n${block(right, task)}`;
  }
  if (task === "event_join") {
    // The first report is named, so an event whose later reports drifted is judged against what started it.
    const others = role("newest").sort((a, b) => a.day.localeCompare(b.day));
    const shown = (swapped ? others.reverse() : others).map(subject => block(subject, task)).join("\n\n");
    const event = `First report:\n${block(role("founder")[0]!, task)}`
      + (shown === "" ? "" : `\n\nOther reports:\n${shown}`);
    const parts = [event, `New report:\n${block(role("new_report")[0]!, task)}`];
    return (swapped ? parts.reverse() : parts).join("\n\n");
  }
  const [a, b] = swapped ? [role("group_b"), role("group_a")] : [role("group_a"), role("group_b")];
  const list = (group: readonly TreeSubjectText[]) => group.map(subject => block(subject, task)).join("\n");
  return `Group A:\n${list(a)}\n\nGroup B:\n${list(b)}`;
}

/** The two readings of one case: sides swapped for yes-or-no questions, two shuffles for numbered ones. */
export function renderTreeReadings(
  task: TreeJudgeTask, caseId: string, subjects: readonly TreeSubjectText[], reask: string,
  topicName: string | null = null, claim: string | null = null,
): [TreeQuestion, TreeQuestion] {
  const ask = (body: string, keys: string[]) => ({ user: `${body}\n\n${reask}`, keys });
  if (isVerdictTask(task)) {
    const turn = (swapped: boolean) => userTurn(task, subjects, swapped, topicName, claim);
    return [ask(turn(false), []), ask(turn(true), [])];
  }
  const first = shuffle(caseId, 1, subjects);
  const second = reshuffle(first, shuffle(caseId, 2, subjects), isOddTask(task));
  const [one, two] = [first, second].map(order => ask(numbered(order, task), order.map(subject => subject.story_key)));
  return [one!, two!];
}

const numbers = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

/** The answer the decoder must write: a verdict, one number, or an event and occurrence number for every report. */
export function treeAnswerSchema(task: TreeJudgeTask, items: number): Record<string, unknown> {
  if (isVerdictTask(task)) return VERDICT_JSON_SCHEMA;
  const number = { type: "integer", enum: numbers(items) };
  const object = (properties: Record<string, unknown>) =>
    ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
  if (isOddTask(task)) return object({ odd: number });
  return object(Object.fromEntries(numbers(items).map(item => [String(item), object({ event: number, occurrence: number })])));
}

/** The longest answer the schema allows, as the decoder would space it. */
export function treeAnswerBytes(task: TreeJudgeTask, items: number): number {
  const largest = isVerdictTask(task) ? { verdict: "UNCLEAR" } : isOddTask(task) ? { odd: items }
    : Object.fromEntries(numbers(items).map(item => [String(item), { event: items, occurrence: items }]));
  return Buffer.byteLength(JSON.stringify(largest, null, 2));
}

/** The reply spelled the shared way, or null when it is not an answer to this question. */
export function readTreeAnswer(task: TreeJudgeTask, content: unknown, keys: readonly string[]): string | null {
  if (isVerdictTask(task)) {
    const verdict = z.strictObject({ verdict: TreeVerdictSchema }).safeParse(content);
    return verdict.success ? verdict.data.verdict : null;
  }
  const items = keys.length;
  const number = z.int().min(1).max(items);
  if (isOddTask(task)) {
    const odd = z.strictObject({ odd: number }).safeParse(content);
    return odd.success ? keys[odd.data.odd - 1]! : null;
  }
  const grouping = z.strictObject(Object.fromEntries(numbers(items).map(
    item => [String(item), z.strictObject({ event: number, occurrence: number })]))).safeParse(content);
  if (!grouping.success) return null;
  const labels = keys.map((_, index) => grouping.data[String(index + 1)]!);
  return encodeGrouping({
    events: groupByLabel(keys, (_, index) => String(labels[index]!.event)),
    occurrences: groupByLabel(keys, (_, index) => `${labels[index]!.event}/${labels[index]!.occurrence}`),
  });
}

/** Whether a returned answer could have come from this case's reports. */
export function isTreeAnswer(task: TreeJudgeTask, answer: string, keys: readonly string[]): boolean {
  if (isVerdictTask(task)) return TreeVerdictSchema.safeParse(answer).success;
  if (isOddTask(task)) return keys.includes(answer);
  try {
    const { events, occurrences } = JSON.parse(answer) as { events: string[][]; occurrences: string[][] };
    const holdsEveryKeyOnce = (groups: string[][]) => [...groups.flat()].sort().join(",") === [...keys].sort().join(",");
    return holdsEveryKeyOnce(events) && holdsEveryKeyOnce(occurrences) && answer === encodeGrouping({ events, occurrences });
  } catch {
    return false;
  }
}
