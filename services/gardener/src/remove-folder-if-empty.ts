/** Is this folder empty, and is it removed if it is? */
import { rmdir } from "node:fs/promises";
import { join } from "node:path";

// A pass that removes the folders its deletions left empty meets two ordinary outcomes: the folder still holds
// something (`ENOTEMPTY`, or `EEXIST` on some systems), or it was never on this disk because its files were decided
// on by name alone (`ENOENT`). Anything else - a permission, a file where a folder belongs - is raised, not passed over.
const ORDINARY_REFUSALS: ReadonlySet<string> = new Set(["ENOTEMPTY", "EEXIST", "ENOENT"]);

/** Removes one folder, named relative to the checkout in POSIX, if it is empty. False when it is not, or is not there. */
export async function removeFolderIfEmpty(repoRoot: string, folder: string): Promise<boolean> {
  try {
    await rmdir(join(repoRoot, ...folder.split("/")));
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && typeof error.code === "string" && ORDINARY_REFUSALS.has(error.code)) return false;
    throw error;
  }
}
