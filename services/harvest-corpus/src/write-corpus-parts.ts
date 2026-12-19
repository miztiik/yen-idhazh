/** Write a complete prepared corpus to invocation scratch and publish its seal last. */
import { lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { CorpusFault, CorpusSealSchema } from "./declare-corpus-contracts";
import type { CorpusSeal, CorpusStartup } from "./declare-corpus-contracts";
import type { CorpusPreparation } from "./prepare-corpus-update";
import { CORPUS_MANIFEST_NAME, corpusPartPath, hashBytes } from "./read-corpus-snapshot";

export async function resolvePrivatePath(root: string, path: string): Promise<string> {
  if (isAbsolute(path) || path.includes("\\") || path.includes(":") || path.split("/").some(p => p === ".." || p === "")) {
    throw new CorpusFault("invalid_input");
  }
  const destination = resolve(root, path);
  const inside = relative(root, destination);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) throw new CorpusFault("invalid_input");
  let parent = destination;
  while (parent !== resolve(root)) {
    try {
      if ((await lstat(parent)).isSymbolicLink()) throw new CorpusFault("invalid_input");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    parent = dirname(parent);
  }
  return destination;
}

function overlaps(a: string, b: string): boolean {
  const suffix = relative(a, b);
  return suffix === "" || (!suffix.startsWith("..") && !isAbsolute(suffix));
}

export async function resolveCorpusPaths(root: string, harvest: CorpusStartup["harvest"], directory?: string) {
  const snapshot = await resolvePrivatePath(root, harvest.snapshot_root);
  const scratch = await resolvePrivatePath(root, harvest.scratch_root);
  const input = harvest.input_root === null ? null : await resolvePrivatePath(root, harvest.input_root);
  const scratchBase = join(root, "backend", "var");
  if (!overlaps(scratchBase, scratch) || scratchBase === scratch
    || overlaps(scratch, snapshot) || overlaps(snapshot, scratch)
    || (input !== null && (overlaps(input, scratch) || overlaps(scratch, input)))) {
    throw new CorpusFault("invalid_input");
  }
  if (directory !== undefined) {
    const diagnostics = await resolvePrivatePath(root, directory);
    if (!overlaps(scratchBase, diagnostics) || diagnostics === scratchBase
      || overlaps(diagnostics, scratch) || overlaps(scratch, diagnostics)
      || overlaps(diagnostics, snapshot) || overlaps(snapshot, diagnostics)
      || (input !== null && (overlaps(diagnostics, input) || overlaps(input, diagnostics)))) {
      throw new CorpusFault("invalid_input");
    }
  }
  return { snapshot, scratch, input };
}

export async function reserveCorpusScratch(path: string) {
  await mkdir(dirname(path), { recursive: true });
  try { await mkdir(path); }
  catch { throw new CorpusFault("write_failed"); }
}

async function writeAtomic(path: string, bytes: Uint8Array | string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  await writeFile(`${path}.tmp`, bytes, { flag: "wx", ...(signal === undefined ? {} : { signal }) });
  signal?.throwIfAborted();
  await rename(`${path}.tmp`, path);
}

export async function writeCorpusParts(
  scratch: string, preparation: CorpusPreparation, signal: AbortSignal,
): Promise<{ manifest_sha256: string; write_part_sha256s: string[]; delete_part_sha256s: string[] }> {
  try {
    const destination = join(scratch, "corpus");
    await mkdir(join(destination, "active"), { recursive: true });
    for (const part of preparation.writeParts) {
      await writeAtomic(join(destination, ...corpusPartPath(part.sha256).split("/")), part.bytes, signal);
    }
    const manifest = JSON.stringify(preparation.snapshot);
    await writeAtomic(join(destination, CORPUS_MANIFEST_NAME), manifest, signal);
    return {
      manifest_sha256: hashBytes(new TextEncoder().encode(manifest)),
      write_part_sha256s: preparation.writeParts.map(part => part.sha256),
      delete_part_sha256s: preparation.deleteParts,
    };
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw new CorpusFault("write_failed");
  }
}

export async function writeCorpusSeal(scratch: string, seal: CorpusSeal): Promise<CorpusSeal> {
  const validated = CorpusSealSchema.parse(seal);
  await writeAtomic(join(scratch, "seal.json"), JSON.stringify(validated));
  return validated;
}

export async function discardPreparedCorpus(scratch: string) {
  await rm(join(scratch, "corpus"), { recursive: true, force: true });
}
