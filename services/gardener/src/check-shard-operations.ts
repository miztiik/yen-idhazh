/** Does any path a shard's commit would change break a rule git would refuse without naming the path, so the refusal can name it? */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { RelPathSchema } from "@idhazh/common-contracts";
import { DeliveryPathSchema } from "@idhazh/data-delivery";
import { containsPath } from "./decide-owned-folders";
import type { ShardClaims } from "./decide-shard-claims";
import { refuseLanding } from "./declare-landing-checks";
import type { LandingCheck } from "./declare-landing-checks";

export type ShardOperations = Readonly<{ writes: readonly string[]; deletions: readonly string[] }>;

type OnDisk = "file" | "folder" | "absent" | "other";

// What the path is in the checkout now, without following a link: a link is neither a file nor a folder here.
async function describeOnDisk(root: string, path: string): Promise<OnDisk> {
  try {
    const info = await lstat(join(root, ...path.split("/")));
    return info.isFile() ? "file" : info.isDirectory() ? "folder" : "other";
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return "absent";
    throw error;
  }
}

// A path both grammars carry: the reply's own, which no punctuation of a command or a workflow can hide in, and the one
// the delivery accepts, which also refuses `.git` and a path git would read as a pattern.
const carriable = (path: string): boolean => RelPathSchema.safeParse(path).success && DeliveryPathSchema.safeParse(path).success;

// The first, in path order, of the paths that hold another operation's path inside them: one of the two is a folder, and
// a batch of paths that nest cannot be read from the tree one name at a time.
function findHoldingPath(paths: readonly string[]): string | undefined {
  const held = new Set(paths);
  const holding = new Set<string>();
  for (const path of paths) {
    const parts = path.split("/");
    for (let length = 1; length < parts.length; length += 1) {
      const above = parts.slice(0, length).join("/");
      if (held.has(above)) holding.add(above);
    }
  }
  return [...holding].sort()[0];
}

/**
 * The first rule the shard's paths break, or null when none is. Every path is held to the same checks in this order, and a
 * refusal names the first path in path order: a path no delivery can carry, or one that holds another's; a deletion the
 * commit listing never held; a path outside the folders its list of claims names; a folder where a file belongs; and a
 * write that is not a plain file in the checkout, or a deletion whose file is still there. Only the last two read the disk.
 */
export async function checkShardOperations(
  input: Readonly<{ root: string; operations: ShardOperations; listed: ReadonlySet<string>; claims: ShardClaims }>,
): Promise<LandingCheck | null> {
  const { root, operations, listed, claims } = input;
  const written = new Set(operations.writes);
  const every = [...operations.writes, ...operations.deletions].sort();

  const unfit = every.find(path => !carriable(path)) ?? findHoldingPath(every);
  if (unfit !== undefined) return refuseLanding("landing-integrity", unfit);

  const unlisted = [...operations.deletions].sort().find(path => !listed.has(path));
  if (unlisted !== undefined) return refuseLanding("deletion-unlisted", unlisted);

  const outside = every.find(path => !(written.has(path) ? claims.write : claims.delete).some(folder => containsPath(path, folder)));
  if (outside !== undefined) return refuseLanding("path-outside-claims", outside);

  let unfinished: string | undefined;
  for (const path of every) {
    const found = await describeOnDisk(root, path);
    if (found === "folder") return refuseLanding("operation-is-folder", path);
    if (unfinished === undefined && (written.has(path) ? found !== "file" : found !== "absent")) unfinished = path;
  }
  return unfinished === undefined ? null : refuseLanding("landing-integrity", unfinished);
}
