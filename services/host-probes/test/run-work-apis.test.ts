/** Does the composer run a command inside exactly the APIs it is told were prepared, in list order, and refuse a bad call before anything starts? */
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runWorkApis, WORK_API_FAMILIES } from "../src/api/run-work-apis";
import type { WorkApiFamily } from "../src/api/run-work-apis";

// A wrapper shaped like the real ones: it takes its allow flag (when given) and `--`, exports one binding variable, notes
// itself in a chain variable and runs the rest of its command with the same exit code.
const wrapperScript = `
  import { basename } from "node:path";
  const name = basename(import.meta.path, ".ts");
  const args = Bun.argv.slice(2);
  const separator = args.indexOf("--");
  const flags = args.slice(0, separator);
  const note = flags.length === 0 ? name : name + "(" + flags.join(" ") + ")";
  const child = Bun.spawn(args.slice(separator + 1), {
    env: {
      ...process.env, ["WORK_API_" + name.toUpperCase()]: "bound",
      WORK_API_CHAIN: [process.env.WORK_API_CHAIN, note].filter(Boolean).join(">"),
    },
    stdin: "inherit", stdout: "inherit", stderr: "inherit",
  });
  process.exitCode = await child.exited;
`;

// The command under test records what it was given and saw, one line a run, and exits 3.
const commandScript = `
  import { appendFileSync } from "node:fs";
  const [, out, ...rest] = Bun.argv;
  appendFileSync(out, JSON.stringify({
    first: process.env.WORK_API_FIRST ?? null, second: process.env.WORK_API_SECOND ?? null,
    chain: process.env.WORK_API_CHAIN ?? null, rest,
  }) + "\\n");
  process.exitCode = 3;
`;
const commandArguments = ["an argument", "--flag-like"];

let directory = "";
const families: WorkApiFamily[] = [];
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "idhazh-work-apis-"));
  for (const name of ["first", "second"]) {
    const entry = join(directory, `${name}.ts`);
    await writeFile(entry, wrapperScript);
    families.push({ name, entry, allow: `--allow-${name}` });
  }
});
afterAll(async () => { await rm(directory, { recursive: true, force: true }); });

async function runCommand(composerArguments: string[]) {
  const out = join(directory, `${crypto.randomUUID()}.jsonl`);
  const code = await runWorkApis({
    root: directory, env: process.env, families,
    args: [...composerArguments, "--", process.execPath, "-e", commandScript, out, ...commandArguments],
  });
  const runs = existsSync(out) ? (await readFile(out, "utf8")).trim().split("\n").map(line => JSON.parse(line)) : [];
  return { code, runs };
}

test("every prepared family wraps the command once, in list order whatever the call order, and the command's arguments and exit code come back unchanged", async () => {
  const { code, runs } = await runCommand(["--prepared", "second,first"]);
  expect(code).toBe(3);
  expect(runs).toEqual([{
    first: "bound", second: "bound", chain: "first(--allow-first)>second(--allow-second)", rest: commandArguments,
  }]);
}, 60000);

test("a strict run leaves the allow flag off every wrapper", async () => {
  const { runs } = await runCommand(["--strict", "--prepared", "first,second"]);
  expect(runs).toEqual([{ first: "bound", second: "bound", chain: "first>second", rest: commandArguments }]);
}, 60000);

test("an empty value runs the command bare, and one family wraps it alone", async () => {
  expect((await runCommand(["--prepared", ""])).runs)
    .toEqual([{ first: null, second: null, chain: null, rest: commandArguments }]);
  expect((await runCommand(["--prepared", "second"])).runs)
    .toEqual([{ first: null, second: "bound", chain: "second(--allow-second)", rest: commandArguments }]);
}, 60000);

test("an unknown or repeated family and a malformed call are refused before the command starts, and the refusal says which", async () => {
  const report = spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const composerArguments of [
      ["--prepared", "first,nope"], ["--prepared", "first,first"], ["--strict"], ["--prepared"], ["--prepared", "first", "--typo"],
    ]) {
      expect(await runCommand(composerArguments)).toEqual({ code: 1, runs: [] });
    }
    const lines = report.mock.calls.map(([line]) => String(line));
    expect(lines).toHaveLength(5);
    expect(lines.every(line => line.startsWith("::error title=Work APIs::"))).toBe(true);
    expect(lines[0]).toContain("nope");
  } finally {
    report.mockRestore();
  }
});

test("every wrapper the production list names is committed and reads the flag the composer passes it", async () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  expect(new Set(WORK_API_FAMILIES.map(({ name }) => name)).size).toBe(WORK_API_FAMILIES.length);
  for (const { entry, allow } of WORK_API_FAMILIES) {
    expect(await Bun.file(join(root, entry)).text(), entry).toContain(`"${allow}"`);
  }
});
