/** How do admitted bytes reach a private source root for the delivery to read, with the checkout's tree and index never touched? */
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { RelPathSchema } from "@idhazh/common-contracts";
import { ControlAdmissionRefusal } from "./declare-control-admission-refusal";
import type { ControlJob } from "./name-control-evidence";

/** What staging needs of an admitted file: the runner it came from, where it lands and the bytes. */
export type StagedControlFile = { readonly job: ControlJob; readonly path: string; readonly bytes: Uint8Array };

const hasErrorCode = (error: unknown, code: "EEXIST"): boolean => error instanceof Error && "code" in error && error.code === code;

// A folder of the staged tree is made by this process and is a plain folder, whatever was there before.
async function makeFolder(path: string): Promise<void> {
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if (!hasErrorCode(error, "EEXIST")) throw error;
  }
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("A staged folder is not a plain folder");
}

/**
 * Copy each file's bytes to its own path under `stageRoot`, a folder of this job's own, so the delivery reads them from
 * there and the checkout is never written to. A path is the one the identity made, so it is a plain relative path; a
 * file already staged at it with the same bytes is left as it is, and one with other bytes refuses the whole set.
 */
export async function stageControlEvidence(stageRoot: string, files: readonly StagedControlFile[]): Promise<void> {
  await mkdir(stageRoot, { recursive: true, mode: 0o700 });
  for (const file of files) {
    const parts = RelPathSchema.parse(file.path).split("/");
    let folder = stageRoot;
    for (const part of parts.slice(0, -1)) {
      folder = join(folder, part);
      await makeFolder(folder);
    }
    const target = join(folder, parts[parts.length - 1] ?? "");
    try {
      await writeFile(target, file.bytes, { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (!hasErrorCode(error, "EEXIST")) throw error;
      const info = await lstat(target);
      if (!info.isFile() || !Buffer.from(file.bytes).equals(await readFile(target))) throw new ControlAdmissionRefusal("local-bytes-differ", file.job, error);
    }
  }
}
