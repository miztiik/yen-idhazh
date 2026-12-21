/** Do these Work receipts name only files this job may deliver? */
import { lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { DateStampSchema } from "@idhazh/common-contracts";
import { WriterIdentitySchema } from "@idhazh/common-contracts/schemas/envelope";
import { DeliveryPathSchema, DeliveryPermittedPathsSchema, permitsDeliveryTarget } from "@idhazh/data-delivery";
import { z } from "zod";
import { namedPath } from "./publisher-base-git";

const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const WorkFileSchema = z.strictObject({
  sourcePath: DeliveryPathSchema,
  targetPath: DeliveryPathSchema,
  fileSha256: Sha256Schema,
  scope: z.string().trim().min(1),
  writer: WriterIdentitySchema,
  date: DateStampSchema,
  shard: z.number().int().nonnegative(),
});

export type WorkDeliveryReceipt = z.infer<typeof WorkFileSchema>;
export type WorkWriteScope = {
  name: string;
  paths: readonly string[];
  writer: z.infer<typeof WriterIdentitySchema>;
};

export async function stageOutput(root: string, path: string, bytes: Buffer): Promise<void> {
  const target = join(root, ...namedPath(path).split("/"));
  const parents = path.split("/").slice(0, -1);
  let parent = root;
  for (const part of parents) {
    parent = join(parent, part);
    try { await mkdir(parent, { mode: 0o700 }); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const info = await lstat(parent);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("Work output parent is not a directory");
  }
  await writeFile(target, bytes, { flag: "wx", mode: 0o600 });
}

export function validateScopes(scopes: readonly WorkWriteScope[], job: z.infer<typeof WriterIdentitySchema>): WorkWriteScope[] {
  if (scopes.length === 0 || new Set(scopes.map(scope => scope.name)).size !== scopes.length) {
    throw new Error("Work write scopes must be named and unique");
  }
  return scopes.map(scope => {
    if (!scope.name.trim()) throw new Error("Work write scope name is empty");
    const paths = DeliveryPermittedPathsSchema.parse([...scope.paths]);
    if (paths.some(path => path === "state" || !path.startsWith("state/"))) {
      throw new Error(`Work scope ${scope.name} must name state paths only`);
    }
    const writer = WriterIdentitySchema.parse(scope.writer);
    if (writer.run_id !== job.run_id || writer.attempt !== job.attempt
      || writer.git_sha !== job.git_sha || writer.shard !== job.shard) {
      throw new Error(`Work scope ${scope.name} writer disagrees with trusted job identity`);
    }
    return { name: scope.name, paths, writer };
  });
}

export function validateReceipts(receipts: readonly WorkDeliveryReceipt[], job: z.infer<typeof WriterIdentitySchema>, date: string) {
  if (receipts.length === 0) throw new Error("At least one completed Work receipt is required");
  const parsed = receipts.map(receipt => WorkFileSchema.parse(receipt));
  if (parsed.some(receipt => receipt.date !== date || receipt.shard !== job.shard
    || receipt.writer.shard !== receipt.shard)) {
    throw new Error("Work receipt date or shard disagrees with its trusted job");
  }
  if (new Set(parsed.map(file => file.targetPath)).size !== parsed.length) {
    throw new Error("Work receipts contain duplicate output targets");
  }
  if (parsed.some(file => !file.targetPath.startsWith("state/"))) {
    throw new Error("Work output receipts may name state files only");
  }
  return parsed;
}

/** Every receipt must sit inside exactly one scope that names its own writer. */
export function checkWorkScopes(receipts: readonly WorkDeliveryReceipt[], scopes: readonly WorkWriteScope[]): void {
  const byName = new Map(scopes.map(scope => [scope.name, scope]));
  for (const receipt of receipts) {
    const scope = byName.get(receipt.scope);
    if (!scope || !isDeepStrictEqual(receipt.writer, scope.writer) || !permitsDeliveryTarget(receipt.targetPath, scope.paths)
      || scopes.filter(candidate => permitsDeliveryTarget(receipt.targetPath, candidate.paths)).length !== 1) {
      throw new Error(`Work output is outside one independent write scope: ${receipt.targetPath}`);
    }
  }
}
