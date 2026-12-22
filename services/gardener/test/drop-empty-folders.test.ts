/** Which empty folders does a deletion leave behind, and which does it leave alone? */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { TaskInputError } from "../src/declare-task-errors";
import { dropEmptyDayFolders } from "../src/drop-empty-day-folders";
import { dropEmptyTrialFolders } from "../src/drop-empty-trial-folders";
import { removeFolderIfEmpty } from "../src/remove-folder-if-empty";
import { makeCheckout, makeFolder, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const on = (root: string, path: string): boolean => existsSync(join(root, ...path.split("/")));
const folders = async (root: string, ...paths: string[]) => {
  for (const path of paths) await mkdir(join(root, ...path.split("/")), { recursive: true });
};

describe("the date folders a deleted file leaves empty", () => {
  test("a day, a month and a year go when they hold nothing else, and the ledger root stays", async () => {
    const root = await makeFolder();
    await folders(root, "state/ledger/2026/09/07");

    await dropEmptyDayFolders(root, "state/ledger/2026/09/07/a.json");

    expect([on(root, "state/ledger/2026/09/07"), on(root, "state/ledger/2026/09"), on(root, "state/ledger/2026")]).toEqual([false, false, false]);
    expect(on(root, "state/ledger")).toBe(true);
  });

  test("a month that still holds a day is kept, and its year with it", async () => {
    const root = await makeCheckout({ "state/ledger/2026/08/31/b.json": "{}" });
    await folders(root, "state/ledger/2026/09/07");

    await dropEmptyDayFolders(root, "state/ledger/2026/09/07/a.json");

    expect([on(root, "state/ledger/2026/09"), on(root, "state/ledger/2026/08/31/b.json")]).toEqual([false, true]);
  });

  test("a day that still holds a file stops the climb at once", async () => {
    const root = await makeCheckout({ "state/ledger/2026/09/07/other.json": "{}" });

    await dropEmptyDayFolders(root, "state/ledger/2026/09/07/a.json");

    expect(on(root, "state/ledger/2026/09/07/other.json")).toBe(true);
  });

  test("a folder that was never on this disk, because its files were decided on by name, is not an error", async () => {
    const root = await makeFolder();

    await dropEmptyDayFolders(root, "state/ledger/2026/09/07/a.json");

    expect(on(root, "state")).toBe(false);
  });

  test("the climb takes at most the three levels of a day folder, and never a folder that is no date", async () => {
    const root = await makeFolder();
    await folders(root, "state/12/2026/09/07");

    await dropEmptyDayFolders(root, "state/12/2026/09/07/a.json");

    // `12` reads as a month, but the climb has taken its three levels before it reaches it.
    expect([on(root, "state/12/2026"), on(root, "state/12")]).toEqual([false, true]);
  });
});

describe("the folders a deleted trial file leaves empty, up to its trial root", () => {
  const ROOT = "state/raw/traces/pipeline-tests/production-settings";

  test("every folder up to and including the root goes with the last file, and nothing above it", async () => {
    const root = await makeFolder();
    await folders(root, `${ROOT}/2026/06/12`);

    await dropEmptyTrialFolders(root, ROOT, `${ROOT}/2026/06/12/seen.jsonl`);

    expect([on(root, `${ROOT}/2026`), on(root, ROOT)]).toEqual([false, false]);
    expect(on(root, "state/raw/traces/pipeline-tests")).toBe(true);
  });

  test("a folder that still holds anything stays, with every folder above it", async () => {
    const root = await makeCheckout({ [`${ROOT}/2026/06/13/kept.jsonl`]: "{}" });
    await folders(root, `${ROOT}/2026/06/12`);

    await dropEmptyTrialFolders(root, ROOT, `${ROOT}/2026/06/12/seen.jsonl`);

    expect([on(root, `${ROOT}/2026/06/12`), on(root, `${ROOT}/2026/06/13/kept.jsonl`)]).toEqual([false, true]);
  });

  test("a file outside the root it is tidied under is refused", async () => {
    const root = await makeFolder();

    await expect(dropEmptyTrialFolders(root, ROOT, "state/raw/traces/pipeline-tests/no-visual-plan/2026/a.jsonl")).rejects.toThrow(TaskInputError);
  });
});

describe("removing one folder", () => {
  test("says whether it went, and treats a folder that holds something or is not there as the ordinary answers", async () => {
    const root = await makeCheckout({ "held/file.txt": "x" });
    await folders(root, "empty");

    expect(await removeFolderIfEmpty(root, "empty")).toBe(true);
    expect(await removeFolderIfEmpty(root, "held")).toBe(false);
    expect(await removeFolderIfEmpty(root, "absent")).toBe(false);
  });
});
