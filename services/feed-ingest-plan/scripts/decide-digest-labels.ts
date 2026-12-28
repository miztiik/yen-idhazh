/** Decide one prepared shard's digest labels from local comparison evidence. */
import {
  DigestLabelBatchInputSchema,
  DigestLabelBatchReplySchema,
} from "../../../packages/common-contracts/src/schemas/digest-label-batch.schema";
import type { DigestLabelBatchInput } from "../../../packages/common-contracts/src/schemas/digest-label-batch.schema";
import { writeLogLine } from "../../../packages/common-contracts/src/write-log-line";

function decideLabels(batch: DigestLabelBatchInput) {
  function chooseSection(scores: Record<string, number>): string | null {
    const byScore = Object.entries(scores).filter(([, score]) => score >= batch.sections.floor)
      .sort(([a, left], [b, right]) => right - left || (a < b ? -1 : a > b ? 1 : 0));
    const [winner, runnerUp] = byScore;
    return winner && (!runnerUp || winner[1] - runnerUp[1] >= batch.sections.margin)
      ? winner[0] : null;
  }

  return batch.items.map(item => ({
    item_id: item.item_id,
    section_id: item.kind === "semantic" ? chooseSection(item.sections) : null,
    tags: (item.kind === "semantic"
      ? Object.entries(item.tags).filter(([id, score]) => score >= batch.tags.floors[id]!).map(([id]) => id)
      : [...item.matched_tags]).sort(),
  }));
}

const raw = await Bun.stdin.text();
let input: unknown;
try {
  input = JSON.parse(raw);
} catch (error) {
  if (!(error instanceof SyntaxError)) throw error;
}
const batch = DigestLabelBatchInputSchema.safeParse(input);
if (!batch.success) {
  writeLogLine("Invalid digest label evidence or decision policy");
  process.exitCode = 1;
} else {
  const reply = DigestLabelBatchReplySchema.parse(decideLabels(batch.data));
  process.stdout.write(JSON.stringify(reply));
}
