/** Which bytes does one file under config/ hold, or the in-memory value a caller puts in its place? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface ConfigTree {
  /** The checkout that holds `config/`; consumer loaders read their own files from it. */
  readonly root: string;
  readonly configRoot: string;
  bytes(file: string): Promise<Uint8Array>;
  text(file: string): Promise<string>;
  json(file: string): Promise<unknown>;
}

/** `replaced` names files whose content is this value instead: a string as text, anything else as JSON. */
export function openConfigTree(root: string, replaced: Readonly<Record<string, unknown>> = {}): ConfigTree {
  const configRoot = join(root, "config");
  const bytes = async (file: string): Promise<Uint8Array> => {
    if (!Object.hasOwn(replaced, file)) return readFile(join(configRoot, file));
    const value = replaced[file];
    return new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
  };
  const text = async (file: string) => new TextDecoder("utf-8", { fatal: true }).decode(await bytes(file));
  return { root, configRoot, bytes, text, json: async (file) => JSON.parse(await text(file)) };
}
