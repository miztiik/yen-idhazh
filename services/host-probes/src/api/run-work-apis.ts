/** Which job-local APIs does one work shard's command run inside, and in what order does the chain start them? */
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { openCommandRun } from "./run-owned-command";

export type WorkApiFamily = {
  name: string;
  // The committed TypeScript entry that starts the API, hands the command its binding and returns the command's exit code.
  entry: string;
  // The flag that lets the command run without this API when it cannot start; a strict run leaves it off.
  allow: string;
};

// Wiring, not a knob: each entry names a wrapper committed in this repository and the flag that wrapper reads, so neither
// can change without a code change to both. A prepared family is wrapped in this order, the first one outermost.
export const WORK_API_FAMILIES: readonly WorkApiFamily[] = [
  { name: "faithfulness", entry: "services/faithfulness-scorer/src/run-faithfulness-task.ts", allow: "--allow-unscored" },
  { name: "search-encoder", entry: "services/text-encoder/src/run-search-encoder-task.ts", allow: "--allow-unencoded" },
];

function readWorkApiArguments(args: readonly string[]): { prepared: string; strict: boolean; command: string[] } {
  const separator = args.indexOf("--");
  if (separator < 0) throw new Error("expected -- COMMAND");
  const command = args.slice(separator + 1);
  if (command.length === 0) throw new Error("a trusted workflow command is required");
  const options = args.slice(0, separator);
  let prepared: string | undefined;
  let strict = false;
  for (let index = 0; index < options.length; index += 1) {
    const option = options[index];
    if (option === "--strict") strict = true;
    else if (option === "--prepared" && prepared === undefined && index + 1 < options.length) prepared = options[++index];
    else throw new Error(`unexpected or incomplete argument ${JSON.stringify(option)}`);
  }
  if (prepared === undefined) throw new Error("--prepared <families> is required; an empty value runs the command bare");
  return { prepared, strict, command };
}

function composeWorkApiCommand(input: {
  families: readonly WorkApiFamily[]; prepared: string; strict: boolean; command: readonly string[];
}): string[] {
  const names = input.prepared === "" ? [] : input.prepared.split(",");
  const unknown = names.filter(name => !input.families.some(family => family.name === name));
  if (unknown.length > 0) throw new Error(`unknown work API ${JSON.stringify(unknown)}`);
  if (new Set(names).size !== names.length) throw new Error(`a work API is named twice in ${JSON.stringify(input.prepared)}`);
  return input.families.filter(family => names.includes(family.name)).reduceRight<string[]>(
    // Bun drops a `--` that directly follows the script, so a call without the allow flag carries a second one.
    (inner, family) => [
      process.execPath, "run", "--no-install", family.entry, ...(input.strict ? ["--", "--"] : [family.allow, "--"]), ...inner,
    ],
    [...input.command],
  );
}

function refuse(what: string, error: unknown): number {
  writeLogLine(`::error title=Work APIs::${what}: ${error instanceof Error ? error.message : String(error)}`);
  return 1;
}

export async function runWorkApis(input: {
  root: string; env: NodeJS.ProcessEnv; args: readonly string[]; families: readonly WorkApiFamily[];
}): Promise<number> {
  let argv: string[];
  try {
    const { prepared, strict, command } = readWorkApiArguments(input.args);
    argv = composeWorkApiCommand({ families: input.families, prepared, strict, command });
  } catch (error) {
    return refuse("the command was not run", error);
  }
  const run = openCommandRun({ root: input.root, env: input.env });
  try {
    return await run.execute(argv);
  } catch (error) {
    return refuse("the command did not start", error);
  } finally {
    run.release();
  }
}

if (import.meta.main) {
  process.exitCode = await runWorkApis({
    root: process.cwd(), env: process.env, args: Bun.argv.slice(2), families: WORK_API_FAMILIES,
  });
}
