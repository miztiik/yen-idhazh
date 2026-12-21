/** How does a file reach its target only after a check of the bytes on disk passes? */
import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** Writes beside the target, reads the bytes back, runs the check and only then renames; returns the bytes read back. */
export async function writeFileAfterCheck(
  target: string,
  data: Uint8Array,
  check: (bytesOnDisk: Uint8Array, temporaryPath: string) => Promise<void>,
): Promise<Uint8Array> {
  const temporary = join(dirname(target), `.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, data, { flag: "wx" });
    const bytesOnDisk = await readFile(temporary);
    await check(bytesOnDisk, temporary);
    await rename(temporary, target);
    return bytesOnDisk;
  } catch (error) {
    try {
      await rm(temporary, { force: true });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], `could not complete or clean up ledger write ${target}`);
    }
    throw error;
  }
}
