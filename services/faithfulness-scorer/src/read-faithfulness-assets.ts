/** Resolve and recheck the exact files approved by the job's asset preparation. */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

export async function readFaithfulnessAsset(root: string, path: string, expected: string): Promise<string> {
  const directory = resolve(root, "backend/var/faithfulness-scorer");
  const file = await realpath(resolve(root, path));
  const inside = relative(directory, file);
  if (!inside || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error("Scoring assets must stay within the prepared asset directory");
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest("hex") !== expected) throw new Error("Scoring asset changed after verification");
  return file;
}
