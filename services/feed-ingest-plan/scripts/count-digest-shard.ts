/** Count one verified planner assignment before starting its model. */
import { parseArgs } from "node:util";
import { CountSchema, DateStampSchema, PositiveCountSchema } from "../../../packages/common-contracts/src/schemas/primitives";
import { readDigestSelection } from "../../../packages/common-contracts/src/schemas/selected-article.schema";

export async function countDigestShard(path: string, controls: { date: string; shard: number; dispatchCount: number }): Promise<number> {
  const date = DateStampSchema.parse(controls.date);
  const count = PositiveCountSchema.parse(controls.dispatchCount);
  const shard = CountSchema.max(count - 1).parse(controls.shard);
  const selection = readDigestSelection(await Bun.file(path).json(), count);
  if (selection.date !== date) throw new Error("Selected articles belong to another UTC day");
  return selection.articles.filter(article => article.worker_assignment === shard).length;
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    "selected-articles": { type: "string" }, date: { type: "string" },
    shard: { type: "string" }, "dispatch-count": { type: "string" },
  }, strict: true });
  if (!values["selected-articles"]) throw new Error("--selected-articles is required");
  process.stdout.write(`${await countDigestShard(values["selected-articles"], {
    date: DateStampSchema.parse(values.date),
    shard: values.shard === undefined ? NaN : Number(values.shard),
    dispatchCount: values["dispatch-count"] === undefined ? NaN : Number(values["dispatch-count"]),
  })}\n`);
}
