/** Does the tree of a commit give each path a shard changes its own mode and object, or nothing, for any number of long names? Real git, a real origin and a real clone. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readOperationBaselines } from "../src/read-operation-baselines";
import { createGitRunner } from "../src/run-git";
import type { RunGit } from "../src/run-git";
import { buildOrigin, fullClone, git, makeSandbox } from "./build-git-sandbox";
import type { GitSandbox } from "./build-git-sandbox";
import { removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

// Two hundred names of about a hundred characters fill more than one group of pathspecs, and every group has to be read.
const MANY = Array.from({ length: 200 }, (_, index) => `state/many/${"x".repeat(80)}-${String(index).padStart(3, "0")}.txt`);
// Every file holds different bytes: git keeps equal files as one object, and two paths would read as one.
const FILES: Record<string, string> = {
  "state/old/a.txt": "a\n", "state/old/b.txt": "b\n", "state/dir/x.txt": "x\n", "state/tool.sh": "#!/bin/sh\n",
  ...Object.fromEntries(MANY.map((path, index) => [path, `many ${index}\n`])),
};

let sandbox: GitSandbox;
let checkout: string;
let revision: string;
beforeAll(async () => {
  sandbox = await makeSandbox();
  checkout = fullClone(sandbox, buildOrigin(sandbox, FILES), "shard");
  // The two modes no data file has, set in the index as git itself reads them: executable, and a link.
  git(sandbox, checkout, "update-index", "--chmod=+x", "state/tool.sh");
  git(sandbox, checkout, "update-index", "--add", "--cacheinfo", `120000,${git(sandbox, checkout, "rev-parse", "HEAD:state/old/a.txt").trim()},state/alias`);
  git(sandbox, checkout, "commit", "--quiet", "-m", "modes");
  revision = git(sandbox, checkout, "rev-parse", "HEAD").trim();
});

const oidOf = (path: string): string => git(sandbox, checkout, "rev-parse", `${revision}:${path}`).trim();
// The id git gives a file of this text, worked out from git's own object format, so two hundred of them cost no process.
const blobIdOf = (text: string): string => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0${text}`).digest("hex");
// The real runner, with each command it is given kept, so a test can say how many commands a read took.
function countingRunner(): { run: RunGit; commands: string[][] } {
  const real = createGitRunner(checkout, { env: sandbox.env });
  const commands: string[][] = [];
  return { commands, run: (args, call) => (commands.push([...args]), real(args, call)) };
}

describe("the baseline of a path", () => {
  test("is a file's mode and object, a folder's own mode, and null for a path the commit does not hold", async () => {
    const baselines = await readOperationBaselines(countingRunner().run, revision, ["state/old/b.txt", "state/old/missing.txt", "state/dir", "state/old/a.txt"]);

    expect([...baselines]).toEqual([
      ["state/dir", { mode: "040000", oid: oidOf("state/dir") }],
      ["state/old/a.txt", { mode: "100644", oid: oidOf("state/old/a.txt") }],
      ["state/old/b.txt", { mode: "100644", oid: oidOf("state/old/b.txt") }],
      ["state/old/missing.txt", null],
    ]);
  });

  test("keeps the mode of an executable file and of a link, so the caller can refuse what is not a plain file", async () => {
    const baselines = await readOperationBaselines(countingRunner().run, revision, ["state/tool.sh", "state/alias"]);

    expect(baselines.get("state/tool.sh")).toEqual({ mode: "100755", oid: oidOf("state/tool.sh") });
    expect(baselines.get("state/alias")).toEqual({ mode: "120000", oid: oidOf("state/old/a.txt") });
  });

  test("is read for every name of a set too long for one command, each in one of the groups, and the answer is in path order", async () => {
    const { run, commands } = countingRunner();
    const absent = ["state/many/absent-first.txt", "state/zzz/absent-last.txt"];

    const baselines = await readOperationBaselines(run, revision, [...MANY, ...absent].reverse());

    expect(commands.length).toBeGreaterThan(1);
    expect([...baselines.keys()]).toEqual([...MANY, ...absent].sort());
    expect(MANY.every(path => baselines.get(path)?.oid === blobIdOf(FILES[path] ?? ""))).toBe(true);
    expect(absent.map(path => baselines.get(path))).toEqual([null, null]);
  });

  test("takes a name that looks like an option or a pattern for only a name", async () => {
    const baselines = await readOperationBaselines(countingRunner().run, revision, ["--help", "state/*.txt"]);

    expect([...baselines]).toEqual([["--help", null], ["state/*.txt", null]]);
  });
});
