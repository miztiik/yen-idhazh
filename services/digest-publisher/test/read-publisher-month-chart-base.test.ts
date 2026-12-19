/** Does one committed snapshot supply the month's search days and retained charts? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { DigestDaySchema } from "@idhazh/common-contracts/schemas/digest-day";
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import { expectedDigestChartPath } from "../../../backend/digest-publication/src/digest-chart-path";
import { DATE, selectedArticle, selection } from "../../../backend/digest-publication/test/read-worker-fixtures";
import { PublisherBaseGit } from "../src/publisher-base-git";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";
import { readPublisherMonthChartBase } from "../src/read-publisher-month-chart-base";

test("reads month days and charts from the committed base", async () => {
  const repository = resolve(import.meta.dir, "../../..");
  const maxFileBytes = 10_000_000;
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim();
  const control = { deadline: performance.now() + 900_000 };
  const git = await PublisherBaseGit.fromCheckedOutCommit(repository, commit, control, {
    maxFiles: 500, maxFileBytes, maxTotalBytes: 100_000_000,
  });
  // This read-only test needs no scratch directory or output files.
  const snapshot = Reflect.construct(
    PublisherBaseSnapshot, [git, control, repository, repository, repository],
  ) as PublisherBaseSnapshot;
  const dayPath = `frontend/public/digest/${DATE.replaceAll("-", "/")}/digest.json`;
  const dayFile = (await snapshot.readNamed([dayPath])).get(dayPath);
  expect(dayFile).not.toBeNull();
  const previousDay = DigestDaySchema.parse(JSON.parse(dayFile!.bytes.toString("utf8")));
  const article = selectedArticle(1);
  const admission = admitDigestInput({
    source: { runId: "17", attempt: 1, revision: "a".repeat(40) },
    selection: selection([article]), dispatchCount: 1, accountingDate: DATE, completedShards: [],
  });
  const actual = await readPublisherMonthChartBase({ snapshot, admission, configRoot: resolve(repository, "config") });
  const priorPath = "frontend/public/digest/2026/12/17/digest.json";
  const prior = DigestDaySchema.parse(JSON.parse(execFileSync(
    "git", ["show", `${commit}:${priorPath}`],
    { cwd: repository, encoding: "utf8", maxBuffer: maxFileBytes },
  )));
  const expectedDay = {
    date: prior.date,
    items: prior.items.map(item => ({ item_id: item.item_id, title: item.title, vertical: item.vertical ?? null })),
    embeddings: prior.embeddings,
  };
  const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const actualDay = actual.monthDays.find(day => day.date === prior.date);
  expect(actualDay).toBeDefined();
  expect(digest(actualDay)).toBe(digest(expectedDay));
  expect(actual.monthDays.some(day => day.date === DATE)).toBe(false);
  const chartItem = previousDay.items.find(item => item.visual?.data_path !== null
    && item.visual?.data_path !== undefined);
  expect(chartItem).toBeDefined();
  const chart = expectedDigestChartPath(DATE, chartItem!.item_id);
  expect(actual.chartPaths.has(chart)).toBe(true);
  expect(actual.chartFiles.find(file => file.path === `frontend/public/${chart}`)?.bytes).toEqual(execFileSync(
    "git", ["show", `${commit}:frontend/public/${chart}`], { cwd: repository },
  ));
  expect(actual.chartPaths.has(expectedDigestChartPath(DATE, article.item_id))).toBe(false);
}, 920_000);
