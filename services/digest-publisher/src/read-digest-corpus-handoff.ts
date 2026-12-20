/** Which private files prove the corpus preparation belongs to this execution? */
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { AccountingDaySchema, DigestItemIdSchema, Sha256Schema, WriterIdentitySchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { CorpusFault, CorpusSealSchema } from "@idhazh/harvest-corpus/contracts";
import { hashBytes } from "@idhazh/harvest-corpus/snapshot";
import { namedPath } from "./publisher-base-git";

export const CORPUS_HANDOFF_PATH = "backend/var/corpus-handoff.json";
const PRIVATE_PREFIX = "backend/var/";
const GitCommit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/).refine(value => value === value.trim());
const PrivatePath = z.string().startsWith(PRIVATE_PREFIX).refine(path => path.length > PRIVATE_PREFIX.length
  && path.split("/").every(part => /^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(part)
    && part === part.trim()));
export const DigestCorpusHandoffSchema = z.strictObject({
  version: z.literal("2026-12-06"),
  identity: WriterIdentitySchema,
  digest_date: AccountingDaySchema,
  trigger: CorpusSealSchema.shape.observation.shape.trigger,
  source_tip: GitCommit,
  input_fault: z.literal("invalid_input").nullable().optional(),
  input_root: PrivatePath.nullable(),
  input_hashes: z.record(z.templateLiteral([DigestItemIdSchema, ".article.json"]), Sha256Schema),
  scratch_root: PrivatePath,
  seal_sha256: Sha256Schema.length(64),
}).meta({
  version: "2026-12-06",
  readCompatibility: "Preserve the completed private digest corpus handoff and its attempt identity.",
  changelog: [{ version: "2026-12-06", change: "Bind the authenticated input and the seal to one Publisher attempt." }],
});

export async function plainCorpusEvidence(
  root: string, path: string, signal: AbortSignal, optional = false,
): Promise<string | null> {
  namedPath(path);
  if (!path.startsWith(PRIVATE_PREFIX)) throw new CorpusFault("invalid_input");
  let current = root;
  const parts = path.split("/");
  for (const [index, part] of parts.entries()) {
    signal.throwIfAborted();
    current = join(current, part);
    const leaf = index === parts.length - 1;
    const info = await lstat(current).catch((error: unknown) => {
      if (optional && error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    });
    if (info === null) return null;
    if (info.isSymbolicLink() || !(leaf ? info.isFile() : info.isDirectory())
      || (leaf && process.platform !== "win32" && (info.mode & 0o111) !== 0)) {
      throw new CorpusFault("invalid_input");
    }
  }
  const resolved = await realpath(current);
  const within = relative(root, resolved);
  if (!within.startsWith(`backend${sep}var${sep}`) || isAbsolute(within)) throw new CorpusFault("invalid_input");
  return resolved;
}

export function bindDigestCorpusHandoff(bytes: Uint8Array, writer: WriterIdentity, date: string) {
  const handoff = DigestCorpusHandoffSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  if (!isDeepStrictEqual(handoff.identity, writer) || handoff.digest_date !== date) {
    throw new CorpusFault("invalid_input");
  }
  return handoff;
}

export function bindDigestCorpusSeal(bytes: Uint8Array, handoff: ReturnType<typeof bindDigestCorpusHandoff>) {
  if (hashBytes(bytes) !== handoff.seal_sha256) throw new CorpusFault("invalid_input");
  const seal = CorpusSealSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  const { observation } = seal;
  const { run_id, attempt, git_sha } = handoff.identity;
  if (observation.run_id !== run_id || observation.attempt !== attempt || observation.git_sha !== git_sha
    || observation.digest_date !== handoff.digest_date || observation.trigger !== handoff.trigger
    || (handoff.input_fault === "invalid_input" && (observation.status !== "failed"
      || observation.fault_reason !== handoff.input_fault || seal.baseline_manifest_sha256 !== null))) {
    throw new CorpusFault("invalid_input");
  }
  return seal;
}
