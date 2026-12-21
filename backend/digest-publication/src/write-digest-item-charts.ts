/** Which identity-derived chart files belong to the newly assembled items? */
import type { DigestChartWrite } from "./digest-day-assembly.types";
import { expectedDigestChartPath } from "./digest-chart-path";
import type { DigestWorkerItem } from "./read-digest-worker-items";
import { DigestItemSchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { VisualDataSchema } from "../../../packages/common-contracts/src/schemas/visual-data.schema";

type DigestItem = ReturnType<typeof DigestItemSchema.parse>;

export function writeDigestItemCharts(
  date: string,
  workers: readonly DigestWorkerItem[],
  admittedItems: readonly DigestItem[],
): DigestChartWrite[] {
  const admitted = new Set(admittedItems.map(item => item.item_id));
  const writes: DigestChartWrite[] = [];
  for (const worker of workers) {
    const visual = worker.visual;
    if (!admitted.has(worker.selected.item_id) || visual?.kind !== "chart"
      || visual.visual_state !== "rendered" || visual.data_path === null) continue;
    const expected = expectedDigestChartPath(date, worker.selected.item_id);
    if (visual.data_path !== expected || visual.spec === null) {
      throw new Error("rendered worker chart is missing its identity-derived path or data");
    }
    let data: unknown;
    try {
      data = JSON.parse(visual.spec);
    } catch {
      throw new Error("rendered worker chart is not valid JSON");
    }
    const parsed = VisualDataSchema.safeParse(data);
    if (!parsed.success || parsed.data.item_id !== worker.selected.item_id) {
      throw new Error("rendered worker chart does not match its item and data contract");
    }
    writes.push({ path: expected, bytes: new TextEncoder().encode(visual.spec) });
  }
  return writes.sort((left, right) => left.path.localeCompare(right.path));
}
