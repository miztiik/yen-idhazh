/** Where are one model repository's files on this machine, downloaded once per commit? */
import { mkdir, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { downloadFile, modelInfo } from "@huggingface/hub";

export type ModelFiles = { commit: string; paths: Map<string, string>; bytes: number };

export async function fetchModelFiles(input: {
  repo: string; revision: string; files: readonly string[]; cacheDir: string;
}): Promise<ModelFiles> {
  const { sha } = await modelInfo({ name: input.repo, revision: input.revision, additionalFields: ["sha"] });
  // The commit names the folder, so a branch that moved downloads afresh and the report says which bytes spoke.
  const folder = join(input.cacheDir, input.repo.replace("/", "--"), sha);
  const paths = new Map<string, string>();
  let bytes = 0;
  for (const file of new Set(input.files)) {
    const target = join(folder, file);
    if (!(await Bun.file(target).exists())) {
      const blob = await downloadFile({ repo: input.repo, path: file, revision: sha });
      if (blob === null) throw new Error(`${input.repo} has no file ${file}`);
      await mkdir(dirname(target), { recursive: true });
      const partial = `${target}.partial`;
      await Bun.write(partial, new Response(blob.stream()));
      if (Bun.file(partial).size !== blob.size) throw new Error(`${input.repo}/${file} downloaded incompletely`);
      await rename(partial, target);
    }
    bytes += Bun.file(target).size;
    paths.set(file, target);
  }
  return { commit: sha, paths, bytes };
}
