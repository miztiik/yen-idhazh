/** Does the history roles' data root refuse every folder whose rewrite could reach the code that runs, or that git could be sent out of? */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HistoryRootRefused, resolveHistoryRoot } from "../src/resolve-history-root";

const scratch: string[] = [];
afterAll(async () => {
  await Promise.all(scratch.splice(0).map(folder => rm(folder, { recursive: true, force: true })));
});

// A folder that holds the code root `code` and a data root `data` beside it, each a plain folder with a `.git` folder.
async function buildWorkspace(): Promise<{ workspace: string; code: string }> {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), "gardener-history-root-")));
  scratch.push(workspace);
  for (const folder of ["code/.git", "data/.git"]) await mkdir(join(workspace, ...folder.split("/")), { recursive: true });
  return { workspace, code: join(workspace, "code") };
}

const refusalOf = (code: string, historyRoot: string) =>
  resolveHistoryRoot(code, historyRoot).then(() => null, (error: unknown) => error);

describe("a data root the history roles work in", () => {
  test("is a sibling of the code root, or nested beside it, with its own git folder, and is answered as its real path", async () => {
    const { workspace, code } = await buildWorkspace();
    await mkdir(join(workspace, "nested", "history", ".git"), { recursive: true });

    expect(await resolveHistoryRoot(code, "../data")).toBe(join(workspace, "data"));
    expect(await resolveHistoryRoot(code, "../nested/history")).toBe(join(workspace, "nested", "history"));
  });

  test("is never the code root, a folder that holds it or a folder inside it, however it is spelled", async () => {
    const { workspace, code } = await buildWorkspace();
    await mkdir(join(workspace, ".git"));
    await mkdir(join(code, "inside", ".git"), { recursive: true });

    for (const historyRoot of [".", "../code", "..", "inside", "../code/inside"]) {
      expect(await refusalOf(code, historyRoot)).toBeInstanceOf(HistoryRootRefused);
    }
  });

  test("is never a link, even to a good data root: a junction is a link too", async () => {
    const { workspace, code } = await buildWorkspace();
    await symlink(join(workspace, "data"), join(workspace, "linked"), "junction");

    expect(await refusalOf(code, "../linked")).toBeInstanceOf(HistoryRootRefused);
    expect(await resolveHistoryRoot(code, "../data")).toBe(join(workspace, "data"));
  });

  test("is not reached through a linked folder that leads back into the code root", async () => {
    const { workspace, code } = await buildWorkspace();
    await mkdir(join(code, "inside", ".git"), { recursive: true });
    await symlink(code, join(workspace, "back"), "junction");

    expect(await refusalOf(code, "../back/inside")).toBeInstanceOf(HistoryRootRefused);
  });

  test("has its own git folder: a .git file, which can send git elsewhere, and no .git are refused", async () => {
    const { workspace, code } = await buildWorkspace();
    await mkdir(join(workspace, "pointed"));
    await writeFile(join(workspace, "pointed", ".git"), "gitdir: ../code/.git\n");
    await mkdir(join(workspace, "bare"));

    expect(await refusalOf(code, "../pointed")).toBeInstanceOf(HistoryRootRefused);
    expect(await refusalOf(code, "../bare")).toBeInstanceOf(HistoryRootRefused);
  });

  test("exists and is a folder", async () => {
    const { workspace, code } = await buildWorkspace();
    await writeFile(join(workspace, "file"), "x");

    expect(await refusalOf(code, "../absent")).toBeInstanceOf(HistoryRootRefused);
    expect(await refusalOf(code, "../file")).toBeInstanceOf(HistoryRootRefused);
  });
});
