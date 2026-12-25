/** Which folder is the data root the history roles work in, and may it be worked in beside the code root? */
import type { Stats } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";

const SEGMENT = "[A-Za-z0-9._-]+";

// The data root as it is named: relative to the code root, one step up at most, then plain segments. It arrives only
// through the owner's `--history-root` argument, written in the workflow step, never by environment or request.
export const HistoryRootSchema = z.string()
  .regex(new RegExp(`^(\\.\\./)?${SEGMENT}(/${SEGMENT})*$`), "A history root is relative, with at most one leading ../ and plain segments")
  .refine(value => value.replace(/^\.\.\//, "").split("/").every(segment => segment !== "." && segment !== ".."), "A history root has no dot segment");

export class HistoryRootRefused extends Error {
  override name = "HistoryRootRefused";
}

/** The data root an owner's own command line names with `--history-root`; any other argument is refused. */
export function readHistoryRootArgument(args: readonly string[]): string {
  const { values } = parseArgs({ args: [...args], options: { "history-root": { type: "string" } } });
  return HistoryRootSchema.parse(values["history-root"]);
}

async function inspect(path: string): Promise<Stats | undefined> {
  try {
    return await lstat(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return undefined;
    throw error;
  }
}

// True when `path` is `folder` or anything under it. Both are real paths.
function holds(folder: string, path: string): boolean {
  const step = relative(folder, path);
  return step !== ".." && !step.startsWith(`..${sep}`) && !isAbsolute(step);
}

/**
 * The data root's real path, once it is a plain folder and not a link, holds its own `.git` folder (a `.git` file can
 * send git elsewhere), and is not the code root, does not hold it and is not inside it. The history rewrite replaces
 * the tree it works in, so nothing the process runs may live there.
 */
export async function resolveHistoryRoot(root: string, historyRoot: string): Promise<string> {
  const target = resolve(root, historyRoot);
  if (!(await inspect(target))?.isDirectory()) throw new HistoryRootRefused("The history root is not a plain folder");
  if (!(await inspect(join(target, ".git")))?.isDirectory()) throw new HistoryRootRefused("The history root has no git folder of its own");
  const [code, data] = await Promise.all([realpath(root), realpath(target)]);
  if (holds(code, data) || holds(data, code)) throw new HistoryRootRefused("The history root is, holds or is inside the code root");
  return data;
}
