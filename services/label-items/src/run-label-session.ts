/** How does a person judge the drawn items one at a time, one keystroke a row? */
import { join } from "node:path";
import { LabelTagSchema } from "./declare-label-row";
import type { LabelTag } from "./declare-label-row";
import type { DrawnRow } from "./draw-label-queue";
import type { Evidence } from "./find-label-evidence";
import { RULE } from "./open-label-queue";
import type { LabelQueue } from "./open-label-queue";
import { isRecorded, labelFor, LABELS_PATH, readRecordedLabels, recordLabel } from "./record-label";

/** One line the person typed; null once the input ends. */
export type Ask = (prompt: string) => Promise<string | null>;
export type Write = (line: string) => void;

const TAG_KEYS: Readonly<Record<string, LabelTag>> = {
  i: "invented_fact", n: "wrong_number", o: "overstated", w: "wrong_subject", c: "not_the_article", x: "unjudgeable",
};

/** Shows one item and takes one answer: the tag, "skip" to pass on the row, or "stop". */
async function promptFor(
  row: DrawnRow, found: Evidence, position: string, ask: Ask, write: Write,
): Promise<LabelTag | "skip" | "stop"> {
  for (const line of ["", RULE, `[${position}]  ${row.date}  ${row.source_url}`, RULE]) write(line);
  if (found.item === null) {
    write(`NOT LABELLABLE: ${found.refusal}.`);
    write("Nothing recorded for this row.");
    return "skip";
  }
  for (const line of [
    `Source headline: ${row.title}`, "", "THE ARTICLE, as the scorer read it", found.item.premise, "", "OUR SUMMARY",
    found.item.summary, "", "Does this assert anything the article does not support?",
    "  [y] yes   [n] no   [s] skip   [q] stop",
  ]) write(line);
  const answer = (await ask("> "))?.trim().toLowerCase() ?? "";
  if (answer === "q" || answer === "") return "stop";
  if (answer === "s") return "skip";
  if (answer === "n") return "none";
  if (answer !== "y") {
    write("not one of the options; nothing recorded");
    return promptFor(row, found, position, ask, write);
  }
  write("Which defect?");
  for (const [key, tag] of Object.entries(TAG_KEYS)) write(`  [${key}] ${tag}`);
  for (;;) {
    const key = await ask("> ");
    if (key === null) return "stop";
    const tag = TAG_KEYS[key.trim().toLowerCase()];
    if (tag !== undefined) return LabelTagSchema.parse(tag);
    write("not one of the options");
  }
}

export async function runLabelSession(input: {
  root: string; session: LabelQueue; labeller: string; ask: Ask; write: Write;
}): Promise<number> {
  const { queue, evidence, drawId } = input.session;
  const path = join(input.root, LABELS_PATH);
  const done = await readRecordedLabels(path);
  let written = 0;
  for (const [index, row] of queue.entries()) {
    if (isRecorded(done, row.label_id, input.labeller)) continue;
    const started = performance.now();
    const answer = await promptFor(row, evidence.get(row.label_id)!, `${index + 1}/${queue.length}`, input.ask, input.write);
    if (answer === "stop") break;
    if (answer === "skip") continue;
    const note = await input.ask("note (enter to skip): ") ?? "";
    written += await recordLabel(path, labelFor(row, {
      drawId, labeller: input.labeller, tag: answer, note, seconds: (performance.now() - started) / 1000,
    }));
  }
  return written;
}
