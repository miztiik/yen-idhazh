/** How does a person draw the faithfulness queue, and label it when they ask to? */
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { openLabelQueue } from "./open-label-queue";
import { LABELS_PATH } from "./record-label";
import { CHECKOUT_ROOT, fromHere } from "./run-from-command-line";
import { runLabelSession } from "./run-label-session";
import { RefusedError } from "./format-report";

const { values } = parseArgs({
  options: {
    "draw-id": { type: "string" }, label: { type: "boolean", default: false },
    labeller: { type: "string", default: "" }, evidence: { type: "string" },
  },
});
const write = (line: string) => void process.stdout.write(`${line}\n`);

async function main(): Promise<number> {
  const session = await openLabelQueue({ root: CHECKOUT_ROOT, drawId: values["draw-id"], evidence: fromHere(values.evidence) });
  for (const line of session.lines) write(line);
  if (!values.label) {
    write("\nread-only. Pass --label --labeller <name> to record verdicts.");
    return 0;
  }
  if (!session.labellers.includes(values.labeller)) {
    throw new RefusedError(`'${values.labeller}' is not in evaluation.labellers. A label needs a human name, `
      + "and the list is what keeps one there.");
  }
  const input = createInterface({ input: process.stdin, terminal: false });
  const lines = input[Symbol.asyncIterator]();
  try {
    const written = await runLabelSession({
      root: CHECKOUT_ROOT, session, labeller: values.labeller, write,
      ask: async prompt => {
        process.stdout.write(prompt);
        const next = await lines.next();
        return next.done ? null : next.value;
      },
    });
    write(`\n${written} label(s) written to ${LABELS_PATH}`);
  } finally {
    input.close();
  }
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  if (!(error instanceof RefusedError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
