/** How does a test ask one check to refuse the committed config with one edit held in memory? */
import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ConfigCheck } from "../src/declare-config-check";
import { openConfigTree } from "../src/read-config-tree";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

// A test edits raw JSON, which has no useful static shape.
export type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export const committed = (file: string): Json => JSON.parse(readFileSync(join(ROOT, "config", file), "utf8"));

/** Set the value at a dotted path, or delete it when `value` is undefined. */
export function put(document: Json, path: string, value: unknown): Json {
  const keys = path.split(".");
  const last = keys.pop()!;
  const holder = keys.reduce((node, key) => node[key], document);
  if (value === undefined) delete holder[last];
  else holder[last] = value;
  return document;
}

export async function refusalOf(check: ConfigCheck, replaced: Record<string, unknown>): Promise<string> {
  try { await check.run(openConfigTree(ROOT, replaced)); }
  catch (error) { return error instanceof Error ? error.message : String(error); }
  return "";
}

/** The committed `file`, edited, must be refused by `check` with a message naming `knob`. */
export async function expectRefused(
  check: ConfigCheck, file: string, edit: (document: Json) => void, knob: string,
): Promise<void> {
  const document = committed(file);
  edit(document);
  expect(await refusalOf(check, { [file]: document })).toContain(knob);
}
