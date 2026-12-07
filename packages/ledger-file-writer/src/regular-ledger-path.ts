/** Resolves a named local ledger path without following links beneath its trusted root. */
import { RelPathSchema } from "@idhazh/common-contracts";
import { lstat, realpath } from "node:fs/promises";
import { resolve } from "node:path";

export async function regularLedgerPath(
  root: string, path: string, kind: "file" | "directory", failure: () => Error,
) {
  const segments = RelPathSchema.parse(path).split("/");
  let current = await realpath(root);
  for (const [index, segment] of segments.entries()) {
    current = resolve(current, segment);
    const info = await lstat(current);
    const directory = index < segments.length - 1 || kind === "directory";
    if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile())) throw failure();
  }
  return current;
}

export function isMissingLedgerPath(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
