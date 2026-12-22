/** Does the telemetry-aggregate task decide from the commit's names alone, fetch only what a due month needs, and find a month that is a year file? Real git, a real origin and a real partial clone. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import { LEDGER_DECLARATIONS, readStoredLedgerFile } from "@idhazh/ledger-file-writer";
import { bindGardenerTask } from "../src/bind-gardener-task";
import { pathsForTask, scheduledRange } from "../src/choose-period-inputs";
import type { TaskContext } from "../src/declare-task-context";
import type { Pass } from "../src/declare-task-pass";
import { CommitCheckout, readCommitListing } from "../src/read-commit-listing";
import { readDoorLedger } from "../src/read-door-ledger";
import { createGitRunner } from "../src/run-git";
import { COMMITTED_CONFIG, GIT_SHA, RUN_ID, committedPolicy } from "./build-committed-task-run";
import { buildOrigin, makeSandbox, originTrees, partialClone } from "./build-git-sandbox";
import type { GitSandbox } from "./build-git-sandbox";
import { censusRow, fileCensusDay, packCensus, storedCensusRow, totalsOf, writeCensusIndex } from "./build-item-health-census";
import { makeFolder, removeCheckouts } from "./make-checkout";
import { recordGardenerEvents } from "./record-gardener-events";

afterAll(removeCheckouts);

const NAME = "telemetry-aggregate";
const TODAY = "2026-08-30";
const committed = (name: string): string => readFileSync(join(COMMITTED_CONFIG, name), "utf8");
const catalog = parseLedgerCatalog(JSON.parse(committed("ledgers.json")));
const bytes = async (root: string, path: string): Promise<Uint8Array> => new Uint8Array(await readFile(join(root, ...path.split("/"))));

// Two publish rows on a day, so the totals of a month say which files were read.
const rowsOf = (day: string, first: number): ItemHealthRow[] => [first, first + 1].map(number => censusRow({ day, number, stage: "publish" }));

// A shard's context over `checkout`, with the listing the shard reads off the commit for the paths its wake names.
async function contextOver(sandbox: GitSandbox, checkout: string, origin: string): Promise<TaskContext> {
  const policy = committedPolicy(NAME, { dry_run: false });
  const git = new CommitCheckout(createGitRunner(checkout, { env: sandbox.env }));
  const periodRange = scheduledRange(NAME, policy, TODAY);
  const listing = await readCommitListing({
    checkout: git, repoRoot: checkout, folders: [...policy.owns, ...policy.reads],
    periodPaths: pathsForTask({ name: NAME, policy, today: TODAY }, periodRange, catalog), trees: originTrees(sandbox, origin).read,
  });
  return {
    repo_root: checkout, today: TODAY, policy, run_id: RUN_ID, attempt: 1, job: "run-tasks", shard: 0, git_sha: GIT_SHA,
    owned_folders: [...await git.committedFolders(policy.owns)], listing, first_ledger_year: "2026", operator_range: null, period_range: periodRange,
    time_left_ms: () => null,
  };
}

async function summariesFiled(checkout: string, pass: Pass) {
  const { door } = await readDoorLedger(checkout, "item-health-summary");
  const rows = [];
  for (const path of pass.written) {
    const file = await readStoredLedgerFile({
      root: join(checkout, "state"), path: path.slice("state/".length), registration: door.registryEntry, admission: LEDGER_DECLARATIONS["item-health-summary"].admission,
    });
    rows.push(...file.rows.map(held => held.row));
  }
  return rows;
}

const heldOnDisk = (checkout: string, path: string): boolean => existsSync(join(checkout, ...path.split("/")));

describe("a due month whose census is raw files in the commit", () => {
  // Two days of April and one of May are due at the wake; a day of July is inside the window and is not.
  const DAYS = { due: ["2025-04-04", "2025-04-17", "2025-05-04"], kept: "2025-07-04" } as const;
  let sandbox: GitSandbox;
  let origin = "";
  let files: Record<string, string> = {};
  let dueRows: ItemHealthRow[] = [];
  let keptFile = "";
  const dueFiles: string[] = [];

  beforeAll(async () => {
    sandbox = await makeSandbox();
    const source = await makeFolder();
    for (const [index, day] of DAYS.due.entries()) {
      const rows = rowsOf(day, 10 * (index + 1));
      dueRows = [...dueRows, ...rows];
      dueFiles.push(await fileCensusDay(source, day, rows));
    }
    keptFile = await fileCensusDay(source, DAYS.kept, rowsOf(DAYS.kept, 90));
    const planted: Record<string, Uint8Array> = {};
    for (const path of [...dueFiles, keptFile]) planted[path] = await bytes(source, path);
    files = { "config/ledgers.json": committed("ledgers.json"), "config/idhazh.json": committed("idhazh.json") };
    origin = buildOrigin(sandbox, { ...files, ...planted });
  });

  test("is summarised from the files the commit lists, which are fetched with the month's folder and no other month's", async () => {
    const checkout = partialClone(sandbox, origin, "shard-raw", "config");
    expect(heldOnDisk(checkout, dueFiles[0] ?? "")).toBe(false);

    const pass = await bindGardenerTask(NAME, "retention").run(await contextOver(sandbox, checkout, origin), recordGardenerEvents().emit);

    expect(pass.written.map(path => path.split("/").slice(3, 6).join("-"))).toEqual([...DAYS.due]);
    expect(await summariesFiled(checkout, pass)).toHaveLength(DAYS.due.length);
    expect(dueFiles.map(path => heldOnDisk(checkout, path))).toEqual(dueFiles.map(() => true));
    // The month inside the window was never named for this wake, so none of it was downloaded.
    expect(heldOnDisk(checkout, keptFile)).toBe(false);
  });

  test("never reads a file the commit does not list, however it sits in the checkout", async () => {
    const checkout = partialClone(sandbox, origin, "shard-stray", "config");
    // Another writer's file of a due day, valid and complete, that nobody committed. Reading the disk would count it.
    const stray = await fileCensusDay(checkout, "2025-04-04", rowsOf("2025-04-04", 500), { run: 9 });
    const context = await contextOver(sandbox, checkout, origin);

    const pass = await bindGardenerTask(NAME, "retention").run(context, recordGardenerEvents().emit);

    const folded = await summariesFiled(checkout, pass);
    const expected = totalsOf(dueRows);
    expect(folded.length).toBe(expected.size);
    for (const each of folded) expect([each.items, each.failed, each.sum_ms ?? 0]).toEqual([...(expected.get(`${each.date} ${each.stage}`) ?? [])]);
    expect(heldOnDisk(checkout, stray)).toBe(true);
  });
});

describe("a due month whose census is a year file in the commit", () => {
  let sandbox: GitSandbox;
  let origin = "";
  let yearFile = "";
  let keptFile = "";
  let rows: ItemHealthRow[] = [];

  beforeAll(async () => {
    sandbox = await makeSandbox();
    const source = await makeFolder();
    // 2025 is packed: April and May are past the window, and July is inside it, all in the one year file.
    rows = ["2025-04-04", "2025-05-04", "2025-07-04"].flatMap((day, index) => rowsOf(day, 10 * (index + 1)));
    const packed = await packCensus(source, { period: "yearly", covers: "2025", rows: rows.map(row => storedCensusRow(row)) });
    yearFile = packed.path;
    const index = await writeCensusIndex(source, "yearly", [packed.entry]);
    // August 2026 is still raw files, and inside the window.
    keptFile = await fileCensusDay(source, "2026-08-04", rowsOf("2026-08-04", 70));
    origin = buildOrigin(sandbox, {
      "config/ledgers.json": committed("ledgers.json"), "config/idhazh.json": committed("idhazh.json"),
      [yearFile]: await bytes(source, yearFile), [index]: await bytes(source, index), [keptFile]: await bytes(source, keptFile),
    });
  });

  test("is found, fetched and summarised, though the clone never downloaded the year file, and no day of the window is", async () => {
    const checkout = partialClone(sandbox, origin, "shard-year", "config");
    expect(heldOnDisk(checkout, yearFile)).toBe(false);

    const pass = await bindGardenerTask(NAME, "retention").run(await contextOver(sandbox, checkout, origin), recordGardenerEvents().emit);

    expect(pass.written.map(path => path.split("/").slice(3, 6).join("-"))).toEqual(["2025-04-04", "2025-05-04"]);
    const folded = await summariesFiled(checkout, pass);
    const expected = totalsOf(rows.filter(row => row.date < "2025-07"));
    expect(folded.length).toBe(expected.size);
    for (const each of folded) expect([each.items, each.failed, each.sum_ms ?? 0]).toEqual([...(expected.get(`${each.date} ${each.stage}`) ?? [])]);
    expect(heldOnDisk(checkout, yearFile)).toBe(true);
    expect(heldOnDisk(checkout, keptFile)).toBe(false);
  });
});
