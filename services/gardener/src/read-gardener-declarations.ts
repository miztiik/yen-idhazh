/** Which configured task declarations does one wake read, and does every one of them keep its contract? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { GardenerConfigSchema, TaskPolicySchema } from "@idhazh/common-contracts";
import type { GardenerConfig, TaskPolicy } from "@idhazh/common-contracts";
import type { z } from "zod";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";

// Where the committed files sit under a config root. The config cannot name its own place, so these are
// the repository's layout and not a knob.
const GARDENER_CONFIG_FILE = "gardener/config/idhazh_gardener.json";
const DECLARATION_FOLDER = "gardener";

// A key a refusal shows comes from a contract. A key the file made up is shown as `?`.
const SHOWN_KEY = /^[A-Za-z0-9_-]{1,64}$/;
const MISSING_CODES = new Set(["ENOENT", "ENOTDIR", "EISDIR"]);
// A byte-order mark stays in the text, so the JSON parser refuses it as the Python reader did.
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export type GardenerDeclarations = {
  readonly config: GardenerConfig;
  // One declaration for each name the config lists, in sorted-name order. A file the config does not name
  // is never opened, so an unrelated file in the folder cannot change a wake.
  readonly tasks: ReadonlyMap<string, TaskPolicy>;
};

async function readCommittedJson(configRoot: string, relative: string): Promise<unknown> {
  const file = `config/${relative}`;
  let bytes: Uint8Array;
  try {
    bytes = await readFile(join(configRoot, relative));
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "";
    throw new GardenerDeclarationRefusal(file, MISSING_CODES.has(code) ? "is missing" : "cannot be read");
  }
  try {
    return JSON.parse(STRICT_UTF8.decode(bytes));
  } catch {
    // The parser's own message can quote the text it stopped at, so it is dropped and not kept as a cause.
    throw new GardenerDeclarationRefusal(file, "is not valid JSON");
  }
}

function describeBrokenRule(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) return "breaks its contract";
  const where = issue.path
    .map(segment => (typeof segment === "string" && !SHOWN_KEY.test(segment) ? "?" : String(segment)))
    .join(".");
  // Only a rule the contracts wrote keeps its wording. A built-in check can quote the value it refused,
  // an unknown key for one, so only its code is kept.
  const what = issue.code === "custom" ? issue.message : issue.code;
  return `breaks its contract at ${where === "" ? "the top level" : where}: ${what}`;
}

function keepContract<Output>(schema: z.ZodType<Output>, value: unknown, relative: string): Output {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new GardenerDeclarationRefusal(`config/${relative}`, describeBrokenRule(parsed.error));
  return parsed.data;
}

/**
 * Read the Gardener config and the declarations it names under `configRoot` (the `config` folder).
 * The input is fixed: one config file and one file for each name it lists.
 */
export async function readGardenerDeclarations(configRoot: string): Promise<GardenerDeclarations> {
  const config = keepContract(GardenerConfigSchema, await readCommittedJson(configRoot, GARDENER_CONFIG_FILE), GARDENER_CONFIG_FILE);
  const tasks = new Map<string, TaskPolicy>();
  for (const name of [...config.task_names].sort()) {
    const relative = `${DECLARATION_FOLDER}/${name}.json`;
    tasks.set(name, keepContract(TaskPolicySchema, await readCommittedJson(configRoot, relative), relative));
  }
  return { config, tasks };
}
