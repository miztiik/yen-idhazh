/** Does the rewrite's diagnostics file keep git's words up to its bound, say when it cut them, and hold one run only? */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createGitDiagnosticsSink, GIT_DIAGNOSTICS_FILE } from "../src/create-git-diagnostics-sink";
import { makeCheckoutRoot, removeCheckoutRoots } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

describe("the diagnostics file of a history rewrite", () => {
  test("keeps git's words up to the bound, then its own [truncated] line, and nothing after it", async () => {
    const file = join(await makeCheckoutRoot(), "evidence", GIT_DIAGNOSTICS_FILE);
    const write = createGitDiagnosticsSink(file, 10);

    write("abcdef\n");
    write("ghijkl\n");
    write("never kept\n");

    expect(await readFile(file, "utf8")).toBe("abcdef\nghi\n[truncated]\n");
  });

  test("keeps words that just fit whole, with no cut line", async () => {
    const file = join(await makeCheckoutRoot(), GIT_DIAGNOSTICS_FILE);

    createGitDiagnosticsSink(file, 10)("0123456789");

    expect(await readFile(file, "utf8")).toBe("0123456789");
  });

  test("removes the file an earlier run left, and makes none while git says nothing", async () => {
    const directory = join(await makeCheckoutRoot(), "evidence");
    const file = join(directory, GIT_DIAGNOSTICS_FILE);
    await mkdir(directory);
    await writeFile(file, "an earlier run\n");

    createGitDiagnosticsSink(file, 10)("");

    expect(existsSync(file)).toBe(false);
  });
});
