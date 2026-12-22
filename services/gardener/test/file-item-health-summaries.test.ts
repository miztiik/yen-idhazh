/** Do the summaries of a month reach the ledger door as one raw file for each day, read back before they are reported, and named in a dry run in the door's own grammar? */
import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { FileIdNameSchema, ItemHealthSummaryRowSchema } from "@idhazh/common-contracts";
import type { ItemHealthSummaryRow } from "@idhazh/common-contracts";
import { LEDGER_DECLARATIONS, readStoredLedgerFile } from "@idhazh/ledger-file-writer";
import { fileItemHealthSummaries, verifyFiledSummaries } from "../src/file-item-health-summaries";
import { planItemHealthSummaryFiles } from "../src/plan-item-health-summary-files";
import { readDoorLedger } from "../src/read-door-ledger";
import { GIT_SHA, RUN_ID, buildCommittedContext, plantCommittedConfig } from "./build-committed-task-run";
import { makeFolder, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const TODAY = "2027-11-15";
const summaryRow = (cells: Record<string, unknown>): ItemHealthSummaryRow => ItemHealthSummaryRowSchema.parse({
  date: "2026-03-04", stage: "publish", items: 3, failed: 1, timed: 2, p50_ms: 100, p90_ms: 200, max_ms: 200, sum_ms: 300, ...cells,
});
// Two days, two stages on the first, in the order the fold files them.
const ROWS = [
  summaryRow({ stage: "plan", timed: 0, p50_ms: null, p90_ms: null, max_ms: null, sum_ms: null }), summaryRow({}),
  summaryRow({ date: "2026-03-17", items: 5, failed: 0, timed: 5, p50_ms: 10, p90_ms: 90, max_ms: 90, sum_ms: 250 }),
];

async function aCheckout() {
  const root = await makeFolder();
  await plantCommittedConfig(root);
  const context = await buildCommittedContext("telemetry-aggregate", root, { today: TODAY, changes: { dry_run: false } });
  return { root, context, summary: await readDoorLedger(root, "item-health-summary") };
}

describe("filing one month's summaries", () => {
  test("is one raw file for each UTC day a row names, under that day, and reads back as the rows that were filed", async () => {
    const { root, context, summary } = await aCheckout();

    const files = await fileItemHealthSummaries(context, summary, "2026-03", ROWS);

    expect(files).toHaveLength(2);
    expect(files[0]).toMatch(/^state\/raw\/item-health-summary\/2026\/03\/04\/[0-9a-f-]{36}\.parquet$/);
    expect(files[1]).toMatch(/^state\/raw\/item-health-summary\/2026\/03\/17\/[0-9a-f-]{36}\.parquet$/);
    const [first, second] = await Promise.all(files.map(path => readStoredLedgerFile({
      root: join(root, "state"), path: path.slice("state/".length), registration: summary.door.registryEntry, admission: LEDGER_DECLARATIONS["item-health-summary"].admission,
    })));
    expect([first?.rows.map(held => held.row), second?.rows.map(held => held.row)]).toEqual([ROWS.slice(0, 2), ROWS.slice(2)]);
  });

  test("is filed under the writer the pass is, which every reader of the ledger verifies", async () => {
    const { root, context, summary } = await aCheckout();

    const [path] = await fileItemHealthSummaries(context, summary, "2026-03", ROWS.slice(2));

    const { envelope } = await readStoredLedgerFile({
      root: join(root, "state"), path: (path ?? "").slice("state/".length), registration: summary.door.registryEntry, admission: LEDGER_DECLARATIONS["item-health-summary"].admission,
    });
    expect([envelope.tier, envelope.ledger, envelope.covers, envelope.identity]).toEqual([
      "raw", "item-health-summary", "2026-03-17",
      { run_id: RUN_ID, attempt: 1, job: "run-tasks", pipeline_name: null, task_name: null, shard: 0, producer: "gardener.tasks.telemetry_aggregate", git_sha: GIT_SHA },
    ]);
  });

  test("is nothing for a month with no rows", async () => {
    const { context, summary } = await aCheckout();

    expect(await fileItemHealthSummaries(context, summary, "2026-03", [])).toEqual([]);
  });
});

describe("a summary that does not read back as it was written", () => {
  const readBackAgainst = async (rows: readonly ItemHealthSummaryRow[]) => {
    const { root, context, summary } = await aCheckout();
    const files = await fileItemHealthSummaries(context, summary, "2026-03", ROWS);
    return verifyFiledSummaries({ repoRoot: root, summary, month: "2026-03", files, rows }).then(() => null, (error: unknown) => error as Error);
  };

  test("passes when the rows are the rows filed", async () => {
    expect(await readBackAgainst(ROWS)).toBeNull();
  });

  test.each<[string, () => ItemHealthSummaryRow[]]>([
    ["a total that differs", () => [ROWS[0] as ItemHealthSummaryRow, summaryRow({ items: 4 }), ROWS[2] as ItemHealthSummaryRow]],
    ["a row the file does not hold", () => [...ROWS, summaryRow({ date: "2026-03-18" })]],
    ["a row the file holds and the rows lack", () => ROWS.slice(0, 2)],
    ["rows in another order", () => [ROWS[1] as ItemHealthSummaryRow, ROWS[0] as ItemHealthSummaryRow, ROWS[2] as ItemHealthSummaryRow]],
  ])("is refused, naming the month's folder, for %s", async (_what, rows) => {
    const refused = await readBackAgainst(rows());

    expect(refused?.message).toBe("state/raw/item-health-summary/2026/03 did not read back as it was written");
  });
});

describe("the files a dry run says it would file", () => {
  test("are one for each UTC day the rows name, oldest first, each in the door's own file-name grammar", async () => {
    const { context, summary } = await aCheckout();

    const planned = planItemHealthSummaryFiles(context, summary, ROWS);

    expect(planned).toHaveLength(2);
    expect(planned.map(path => path.slice(0, path.lastIndexOf("/")))).toEqual([
      "state/raw/item-health-summary/2026/03/04", "state/raw/item-health-summary/2026/03/17",
    ]);
    for (const path of planned) expect(FileIdNameSchema.safeParse(path.slice(path.lastIndexOf("/") + 1)).success).toBe(true);
  });

  test("are the same for every dry run of one run, and differ from one day to the next and from one run to the next", async () => {
    const { context, summary } = await aCheckout();
    const other = { ...context, run_id: "2027-11-15-19000000002" };

    const planned = planItemHealthSummaryFiles(context, summary, ROWS);
    const [first, second] = planned;

    expect(planItemHealthSummaryFiles(context, summary, ROWS)).toEqual(planned);
    expect(first).not.toBe(second);
    expect(planItemHealthSummaryFiles(other, summary, ROWS.slice(0, 1))[0]).not.toBe(first);
  });
});
