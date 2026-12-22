/** Is a shard over its download budget only when its tasks downloaded strictly more than it, and unmeasured when nobody measured it? */
import { expect, test } from "bun:test";
import { readDownloadBudget } from "../src/read-download-budget";

const MEGABYTE = 1024 * 1024;

test("a shard nobody measured is not over, and says it was not measured", () => {
  expect(readDownloadBudget(null, 1)).toEqual({ downloaded_bytes: null, over_budget: false });
});

test("adds what each folder took, and is over only when that is strictly more than the budget in megabytes of 1024 * 1024 bytes", () => {
  const folders = new Map([["state/a", 100 * MEGABYTE], ["state/b", 28 * MEGABYTE]]);

  expect(readDownloadBudget(folders, 128)).toEqual({ downloaded_bytes: 128 * MEGABYTE, over_budget: false });
  expect(readDownloadBudget(new Map([...folders, ["state/c", 1]]), 128)).toEqual({ downloaded_bytes: 128 * MEGABYTE + 1, over_budget: true });
  expect(readDownloadBudget(new Map(), 128)).toEqual({ downloaded_bytes: 0, over_budget: false });
});
