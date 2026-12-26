/** Where do an evaluation run's files go, and how are they written and read? */
import { mkdir, rename, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { z } from "zod";

export const ANSWERS_FILE = "answers.json";
export const FAITHFULNESS_FILE = "faithfulness.json";
export const RELEVANCE_FILE = "relevance.json";

/** A path inside the workspace, as a relative POSIX path. */
export function insideWorkspace(root: string, path: string): string {
  const local = relative(root, resolve(root, path));
  if (!local || local.startsWith("..") || isAbsolute(local)) throw new Error(`${path} is not inside the workspace`);
  return local.replaceAll("\\", "/");
}

export async function writeRecords(root: string, directory: string, name: string, value: unknown): Promise<void> {
  await mkdir(join(root, directory), { recursive: true });
  const temporary = join(root, directory, `${name}.tmp`);
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(temporary, join(root, directory, name));
}

export async function readRecords<T>(root: string, directory: string, name: string, schema: z.ZodType<T>): Promise<T> {
  return schema.parse(await Bun.file(join(root, directory, name)).json());
}
