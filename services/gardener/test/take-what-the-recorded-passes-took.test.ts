/** Does each retention task take exactly the files the pass it replaced took, and write what it wrote? */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PublicationInventoryDefaults } from "@idhazh/common-contracts/schemas/publication-inventory";
import { makeFolder, plantFiles, removeCheckouts } from "./make-checkout";
import { plantCommittedConfig, runCommittedTask } from "./build-committed-task-run";

afterAll(removeCheckouts);

// Each pass of the old state cleanup was run once, live and dry, over one fixed checkout with the committed
// windows, and what it removed and wrote was recorded before the pass went. This is that checkout, as far as the
// retention tasks that still hold a pass read it: files on both sides of every window the committed config draws on
// `TODAY`. The removals below are what was recorded, and each task now runs over the same tree with its committed declaration.
const TODAY = "2027-11-15";

const trace = (run: string): string => `state/traces/${run.slice(0, 4)}/${run.slice(5, 7)}/${run.slice(8, 10)}/${run}-1-work-00.jsonl`;
const fragment = (day: string): string => `state/digest-fragments/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}/${day}-1.json`;
const published = (day: string, name: string): string => `frontend/public/digest/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}/${name}`;

const TREE: Record<string, string> = {};
for (const run of ["2027-11-07-1", "2027-11-08-1", "2027-11-09-1", "2027-11-20-1"]) TREE[trace(run)] = `${JSON.stringify({ name: "item", run })}\n`;
for (const day of ["2026-10-19", "2026-10-20", "2026-10-21", "2027-11-15"]) TREE[fragment(day)] = "{}\n";
for (const [day, pictures] of Object.entries({ "2026-10-19": ["ai-0001.json", "ai-0002.json"], "2026-10-20": ["ai-0003.json"], "2026-10-21": ["ai-0004.json"], "2027-11-15": ["ai-0005.json"] })) {
  TREE[published(day, "digest.json")] = `{"date": "${day}"}\n`;
  TREE[published(day, "run.json")] = "{}\n";
  for (const name of pictures) TREE[published(day, name)] = "x".repeat(1000);
}
// The publisher's inventory names none of these pictures, so every one past the window may go.
TREE["frontend/public/publication.json"] = JSON.stringify(PublicationInventoryDefaults);

const RECORDED_REMOVALS: Record<string, string[]> = {
  traces: [trace("2027-11-07-1"), trace("2027-11-08-1")],
  "digest-fragments": [fragment("2026-10-19"), fragment("2026-10-20")],
  "visual-prune": [published("2026-10-19", "ai-0001.json"), published("2026-10-19", "ai-0002.json"), published("2026-10-20", "ai-0003.json")],
};
// Only the picture task files a report, and it files it through the ledger door whether or not the pass is a dry run.
const FILES_A_REPORT = new Set(["visual-prune"]);

const bytesOn = (root: string, path: string): string | null => {
  const file = join(root, ...path.split("/"));
  return existsSync(file) ? readFileSync(file, "utf8") : null;
};

async function aCheckout(): Promise<string> {
  const root = await makeFolder();
  await plantFiles(root, TREE);
  await plantCommittedConfig(root);
  return root;
}

describe.each(Object.keys(RECORDED_REMOVALS))("%s", name => {
  const recorded = RECORDED_REMOVALS[name] ?? [];

  test("on a dry run names every file the pass removed, writes only its report, and changes no file", async () => {
    const root = await aCheckout();

    const { pass } = await runCommittedTask(name, root, { today: TODAY, changes: { dry_run: true } });

    expect([...pass.taken].sort()).toEqual(recorded);
    expect([pass.written, pass.appended.length, pass.dry_run]).toEqual([[], FILES_A_REPORT.has(name) ? 1 : 0, true]);
    for (const [path, text] of Object.entries(TREE)) expect(bytesOn(root, path)).toBe(text);
  });

  test("on a live run removes exactly those files, and takes exactly what it removed", async () => {
    const root = await aCheckout();

    const { pass } = await runCommittedTask(name, root, { today: TODAY, changes: { dry_run: false } });

    expect([...pass.taken].sort()).toEqual(recorded);
    for (const [path, text] of Object.entries(TREE)) expect(bytesOn(root, path)).toBe(recorded.includes(path) ? null : text);
  });
});
