/** Which JSON does one committed file hold, and which closed word refuses it when it holds none? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { nameReadFailure } from "./name-read-failure";

// A byte-order mark stays in the text, so the JSON parser refuses it, as the Python reader did.
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

async function readStrictJson(path: string, file: string): Promise<unknown> {
  let bytes: Uint8Array;
  try {
    bytes = await readFile(path);
  } catch (error) {
    throw new GardenerDeclarationRefusal(file, nameReadFailure(error));
  }
  try {
    return JSON.parse(STRICT_UTF8.decode(bytes));
  } catch {
    // The parser's own message can quote the text it stopped at, so it is dropped and not kept as a cause.
    throw new GardenerDeclarationRefusal(file, "not-json");
  }
}

/**
 * The parsed JSON of `file`, a path from the repository root such as `config/push-retry.json`, read under `root`, the
 * checkout. A file that is missing, cannot be read or is not UTF-8 JSON is refused with that file and one closed word,
 * and never with a word of the file.
 */
export function readCommittedJson(root: string, file: string): Promise<unknown> {
  return readStrictJson(join(root, ...file.split("/")), file);
}

/** The same read of `relative`, a file under the `config` folder `configRoot` names, refused as `config/<relative>`. */
export function readConfigJson(configRoot: string, relative: string): Promise<unknown> {
  return readStrictJson(join(configRoot, relative), `config/${relative}`);
}

/** `value` as the one JSON object `file` must hold, refused as `not-an-object` when it is anything else. */
export function requireJsonObject(value: unknown, file: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new GardenerDeclarationRefusal(file, "not-an-object");
  }
  return value as Record<string, unknown>;
}
