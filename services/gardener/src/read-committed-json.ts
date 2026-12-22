/** Which JSON does one committed config file hold, and which closed word refuses it when it holds none? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { nameReadFailure } from "./name-read-failure";

// A byte-order mark stays in the text, so the JSON parser refuses it, as the declaration reader does.
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * The parsed JSON of `file`, a path from the repository root such as `config/push-retry.json`, read under `root`, the
 * checkout. A file that is missing, cannot be read or is not UTF-8 JSON is refused with that file and one closed word,
 * and never with a word of the file: the parser's own message can quote the text it stopped at, so it is dropped.
 */
export async function readCommittedJson(root: string, file: string): Promise<unknown> {
  let bytes: Uint8Array;
  try {
    bytes = await readFile(join(root, ...file.split("/")));
  } catch (error) {
    throw new GardenerDeclarationRefusal(file, nameReadFailure(error));
  }
  try {
    return JSON.parse(STRICT_UTF8.decode(bytes));
  } catch {
    throw new GardenerDeclarationRefusal(file, "not-json");
  }
}
