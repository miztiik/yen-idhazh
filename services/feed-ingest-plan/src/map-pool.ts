/** How does a bounded number of workers finish every item without losing completed work? */
import { PositiveCountSchema } from "@idhazh/common-contracts";

export async function mapPool<T, R>(items: readonly T[], concurrency: number, execute: (item: T) => Promise<R>): Promise<R[]> {
  PositiveCountSchema.parse(concurrency);
  const output: R[] = new Array(items.length);
  let next = 0;
  const workers = await Promise.allSettled(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      const item = items[index];
      if (item === undefined) throw new Error("Pool received a sparse input");
      output[index] = await execute(item);
    }
  }));
  const failures = workers.flatMap(worker => worker.status === "rejected" ? [worker.reason] : []);
  if (failures.length) throw new AggregateError(failures, "Work pool failed; completed work is retained");
  return output;
}
