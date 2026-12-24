/** Does the visual-prune task file the report the old pass filed, and only where it may? */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PublicationInventoryDefaults } from "@idhazh/common-contracts/schemas/publication-inventory";
import { TaskInputError } from "../src/declare-task-errors";
import { PruneInterruptedError } from "../src/declare-task-pass";
import { GardenerDeclarationRefusal } from "../src/declare-gardener-refusals";
import { GIT_SHA, RUN_ID, committedPolicy, plantCommittedConfig, runCommittedTask } from "./build-committed-task-run";
import { VISUAL_PRUNES_LEDGER } from "../src/file-visual-prune-report";
import { makeFolder, plantFiles, removeCheckouts } from "./make-checkout";
import { readReportOf } from "./read-filed-report";

afterAll(removeCheckouts);

const NAME = "visual-prune";
const DIGEST = "frontend/public/digest";
// The day the committed window is measured from in the tree the old passes were recorded over: the first kept day is
// 390 days before it, 2026-10-21, and a day before that is past the window.
const TODAY = "2027-11-15";
const REPORT_PATH = /^state\/raw\/visual-prunes\/2027\/11\/15\/[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}\.parquet$/;

const dayFolder = (day: string): string => `${DIGEST}/${day.replaceAll("-", "/")}`;
const picture = (day: string, name = "ai-0000000001.json"): string => `${dayFolder(day)}/${name}`;
const held = (root: string, path: string): boolean => existsSync(join(root, ...path.split("/")));

// The tree the old passes were recorded over: a published day holds its payloads and its pictures, the pictures are
// 1000 bytes each, and the day's own payloads are the record that the day happened.
const OLD_PASS_TREE: Record<string, string> = {};
for (const [day, pictures] of Object.entries({ "2026-10-19": ["ai-0001.json", "ai-0002.json"], "2026-10-20": ["ai-0003.json"], "2026-10-21": ["ai-0004.json"], "2027-11-15": ["ai-0005.json"] })) {
  OLD_PASS_TREE[`${dayFolder(day)}/digest.json`] = `{"date": "${day}"}\n`;
  OLD_PASS_TREE[`${dayFolder(day)}/run.json`] = "{}\n";
  for (const name of pictures) OLD_PASS_TREE[`${dayFolder(day)}/${name}`] = "x".repeat(1000);
}
const REMOVED = [picture("2026-10-19", "ai-0001.json"), picture("2026-10-19", "ai-0002.json"), picture("2026-10-20", "ai-0003.json")];

// What the old pass filed over that tree, key by key, recorded before the pass was deleted.
const RECORDED = {
  bytes_reclaimed: 0, candidates_found: 3, cutoff_date: "2026-10-21", date: TODAY, deleted: 0, dry_run: true, fuse_tripped: false,
  max_deletes_per_run: 200, oldest_kept: "2026-10-21", payload_bytes_after: 3052, payload_bytes_before: 3052, policy_months: 13,
  run_id: RUN_ID, skipped_by_fuse: 0, version: "2026-12-24", window_end: "2026-10-20", window_start: "2026-10-13",
};

const INVENTORY = "frontend/public/publication.json";
// A publication inventory still naming these pictures, as the publisher writes it beside the digest tree.
const inventoryNaming = (...paths: string[]): string => JSON.stringify({
  ...PublicationInventoryDefaults,
  entries: paths.map(path => ({ root: "public", path: path.slice("frontend/public/".length), bytes: 1000, items: 0 })),
});

// A checkout holding these files, the inventory the publisher keeps and the config the ledger door reads, as a shard's does.
async function aCheckout(files: Record<string, string>): Promise<string> {
  const root = await makeFolder();
  await plantFiles(root, { [INVENTORY]: inventoryNaming(), ...files });
  await plantCommittedConfig(root);
  return root;
}
const thousandBytes = "x".repeat(1000);
const threePictures = () => aCheckout(Object.fromEntries([0, 1, 2].map(number => [picture("2026-10-20", `p-${String(number).padStart(10, "0")}.json`), thousandBytes])));

describe("the report a pass files", () => {
  test("goes into the one ledger the declaration appends to, which is what lets the runner hold the report to it", () => {
    expect(committedPolicy(NAME).appends_to).toEqual([VISUAL_PRUNES_LEDGER]);
  });

  test.each([["dry", true], ["live", false]])("is the row the old pass filed, key by key, on a %s run", async (_mode, dryRun) => {
    const root = await aCheckout(OLD_PASS_TREE);

    const { pass } = await runCommittedTask(NAME, root, { today: TODAY, changes: { dry_run: dryRun } });

    const { row } = await readReportOf(root, pass);
    expect(row).toEqual(dryRun ? RECORDED : { ...RECORDED, bytes_reclaimed: 3000, deleted: 3, dry_run: false, payload_bytes_after: 52 });
    expect(pass.taken).toEqual(REMOVED);
    expect(REMOVED.map(path => held(root, path))).toEqual(REMOVED.map(() => dryRun));
    // The day's own payloads and every kept picture are never candidates.
    const never = Object.keys(OLD_PASS_TREE).filter(path => !REMOVED.includes(path));
    expect(never.map(path => held(root, path))).toEqual(never.map(() => true));
  });

  test("goes through the ledger door as one raw file of the wake's day, held to what the writer's identity says", async () => {
    const root = await aCheckout(OLD_PASS_TREE);

    const { pass } = await runCommittedTask(NAME, root, { today: TODAY, changes: { dry_run: true } });

    const [appended] = pass.appended;
    expect([pass.appended.length, appended, pass.written]).toEqual([1, expect.stringMatching(REPORT_PATH), []]);
    expect(held(root, appended ?? "")).toBe(true);
    const { envelope } = await readReportOf(root, pass);
    expect([envelope.tier, envelope.ledger, envelope.covers, envelope.identity]).toEqual([
      "raw", "visual-prunes", TODAY,
      { run_id: RUN_ID, attempt: 1, job: "run-tasks", pipeline_name: null, task_name: null, shard: 0, producer: "gardener.tasks.visual_prune", git_sha: GIT_SHA },
    ]);
  });

  test("names what the fuse held back, which the walk cannot count past its ceiling", async () => {
    const root = await threePictures();

    const { pass } = await runCommittedTask(NAME, root, { today: TODAY, changes: { max_deletes_per_run: 2 } });

    const { row } = await readReportOf(root, pass);
    expect([row.deleted, row.skipped_by_fuse, row.fuse_tripped, row.max_deletes_per_run, row.bytes_reclaimed, row.candidates_found]).toEqual([2, 1, true, 2, 2000, 3]);
    expect([pass.stopped_because, pass.taken.length]).toEqual(["ceiling", 2]);
  });

  test("names the held back on a dry run too, which deletes and reclaims nothing", async () => {
    const root = await threePictures();

    const { pass } = await runCommittedTask(NAME, root, { today: TODAY, changes: { dry_run: true, max_deletes_per_run: 2 } });

    const { row } = await readReportOf(root, pass);
    expect([row.deleted, row.skipped_by_fuse, row.fuse_tripped, row.bytes_reclaimed]).toEqual([0, 1, true, 0]);
  });

  test("is one file for each pass, and each says what its own pass did", async () => {
    const root = await threePictures();
    const knobs = { today: TODAY, changes: { max_deletes_per_run: 2 } };

    const first = (await runCommittedTask(NAME, root, knobs)).pass;
    const second = (await runCommittedTask(NAME, root, knobs)).pass;

    expect(first.appended).not.toEqual(second.appended);
    const rows = [(await readReportOf(root, first)).row, (await readReportOf(root, second)).row];
    expect(rows.map(row => [row.deleted, row.skipped_by_fuse, row.candidates_found])).toEqual([[2, 1, 3], [1, 0, 1]]);
  });

  test("covers only the days a person named, when one named a range", async () => {
    const root = await aCheckout(OLD_PASS_TREE);

    const { pass } = await runCommittedTask(NAME, root, { today: TODAY, periodRange: ["2026-10-20", "2026-10-20"], changes: { dry_run: true } });

    const { row } = await readReportOf(root, pass);
    expect([row.window_start, row.window_end, row.candidates_found]).toEqual(["2026-10-20", "2026-10-20", 1]);
  });

  test.each<[string, Record<string, unknown>, number, string | null, string | null, string | null]>([
    ["a window of days counts thirty-day months", { unit: "days", value: 390 }, 13, "2026-10-21", "2026-10-13", "2026-10-20"],
    ["a window of days under a month says none", { unit: "days", value: 29 }, 0, "2027-10-17", "2027-10-09", "2027-10-16"],
    ["a window of months says its months", { unit: "months", value: 13 }, 13, "2026-11-01", "2026-10-24", "2026-10-31"],
    ["a window that keeps every day is a policy that is switched off", { unit: "forever" }, -1, null, null, null],
  ])("says its policy in months: %s", async (_label, window, months, cutoff, start, end) => {
    const root = await aCheckout({ [picture("2026-10-28")]: thousandBytes, [picture("2027-10-10")]: thousandBytes });

    const { pass } = await runCommittedTask(NAME, root, { today: TODAY, changes: { window, dry_run: true } });

    const { row } = await readReportOf(root, pass);
    expect([row.policy_months, row.cutoff_date, row.window_start, row.window_end]).toEqual([months, cutoff, start, end]);
  });
});

describe("the pictures a publication still names", () => {
  test("are kept, and counted as no candidate", async () => {
    const named = picture("2026-10-20", "ai-0003.json");
    const root = await aCheckout({ ...OLD_PASS_TREE, [INVENTORY]: inventoryNaming(named) });

    const { pass } = await runCommittedTask(NAME, root, { today: TODAY, changes: { dry_run: false } });

    const { row } = await readReportOf(root, pass);
    expect([pass.taken, held(root, named), row.candidates_found, row.deleted]).toEqual([REMOVED.slice(0, 2), true, 2, 2]);
  });

  test("are all kept when the inventory cannot be read, and the pass stops", async () => {
    const kept = picture("2026-10-20");
    const root = await aCheckout({ [kept]: thousandBytes, [INVENTORY]: "not an inventory" });

    const refused = await runCommittedTask(NAME, root, { today: TODAY }).then(() => null, (error: unknown) => error);

    expect(refused).toBeInstanceOf(TaskInputError);
    expect((refused as Error).message).toContain(INVENTORY);
    expect(held(root, kept)).toBe(true);
  });
});

describe("a pass that has nothing to walk", () => {
  test("is neither walked nor reported, and needs no config, when the commit does not hold the tree", async () => {
    const root = await makeFolder();

    const { pass } = await runCommittedTask(NAME, root, { today: TODAY });

    expect([pass.seen, pass.taken, pass.appended]).toEqual([0, [], []]);
    expect(held(root, "state")).toBe(false);
  });

  test("takes nothing and still reports the backlog when the window keeps every day", async () => {
    const kept = picture("2026-10-20");
    const root = await aCheckout({ [kept]: thousandBytes });

    const { pass } = await runCommittedTask(NAME, root, { today: TODAY, changes: { window: { unit: "forever" } } });

    const { row } = await readReportOf(root, pass);
    expect([held(root, kept), pass.taken, row.policy_months, row.cutoff_date, row.candidates_found, row.oldest_kept]).toEqual([true, [], -1, null, 0, null]);
  });
});

describe("the declaration the task is handed", () => {
  test.each<[string, Record<string, unknown>]>([
    ["owns more than one folder", { owns: [DIGEST, "frontend/public/other"] }],
    ["names no ceiling for the fuse", { max_deletes_per_run: null }],
  ])("is refused when it %s, before anything is walked", async (_label, changes) => {
    const root = await aCheckout({ [picture("2026-10-20")]: thousandBytes });

    const refused = await runCommittedTask(NAME, root, { today: TODAY, changes }).then(() => null, (error: unknown) => error);

    expect(refused).toBeInstanceOf(TaskInputError);
    expect((refused as Error).message).toContain("owns exactly one folder and names a max_deletes_per_run");
    expect(held(root, picture("2026-10-20"))).toBe(true);
  });
});

describe("a report that cannot be filed", () => {
  test("stops the pass before anything is deleted when the config it needs cannot be read", async () => {
    const kept = picture("2026-10-20");
    const root = await aCheckout({ [kept]: thousandBytes });
    await writeFile(join(root, "config", "idhazh.json"), JSON.stringify({ ledger: { format: "json" } }));

    const refused = await runCommittedTask(NAME, root, { today: TODAY }).then(() => null, (error: unknown) => error);

    expect(refused).toBeInstanceOf(GardenerDeclarationRefusal);
    expect(refused).toMatchObject({ file: "config/idhazh.json", rule: "invalid_value@ledger.format" });
    expect(held(root, kept)).toBe(true);
  });

  test("carries what the pass had already deleted when the filing itself fails", async () => {
    const gone = picture("2026-10-20");
    // A file where the ledger's raw folder belongs, so the door cannot make the folder the report goes into.
    const root = await aCheckout({ [gone]: thousandBytes, "state/raw": "not a folder" });

    const stopped = await runCommittedTask(NAME, root, { today: TODAY }).then(() => null, (error: unknown) => error);

    expect(stopped).toBeInstanceOf(PruneInterruptedError);
    const { so_far: soFar } = stopped as PruneInterruptedError;
    expect([soFar.taken, soFar.stopped_because, soFar.fault, soFar.bytes_freed, held(root, gone)]).toEqual([[gone], "failed", "raised", 1000, false]);
  });

  test("files nothing when the ledger's family takes no new rows, and the pass still reports what it took", async () => {
    const gone = picture("2026-10-20");
    const root = await aCheckout({ [gone]: thousandBytes });
    const registry = JSON.parse(await readFile(join(root, "config", "ledgers.json"), "utf8")) as { families: { name: string; lifecycle_status: string }[] };
    for (const family of registry.families) if (family.name === "visual-prunes") family.lifecycle_status = "paused";
    await writeFile(join(root, "config", "ledgers.json"), JSON.stringify(registry));

    const { pass } = await runCommittedTask(NAME, root, { today: TODAY });

    expect([pass.taken, pass.appended, held(root, "state/raw")]).toEqual([[gone], [], false]);
  });
});
