/** What does one committed config file hold, read as JSON, and which closed word says why it cannot be read? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { nameReadFailure } from "./name-read-failure";

// A byte-order mark stays in the text, so the JSON parser refuses it, as the declaration reader does.
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * The JSON of one named file under the `config` folder `configRoot` names. A file that is missing, cannot be
 * read or is not JSON is refused with the committed file's own name and one closed word, never a word of the file.
 */
export async function readConfigJson(configRoot: string, relative: string): Promise<unknown> {
  const file = `config/${relative}`;
  let bytes: Uint8Array;
  try {
    bytes = await readFile(join(configRoot, relative));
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
