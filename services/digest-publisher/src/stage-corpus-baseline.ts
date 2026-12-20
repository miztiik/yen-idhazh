/** Materialize the verified manifest and its exact named parts from one fetched Git revision. */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { CorpusSettings } from "@idhazh/harvest-corpus/config";
import type { CorpusSnapshot } from "@idhazh/harvest-corpus/contracts";
import { CORPUS_MANIFEST_NAME, corpusPartPath, verifyCorpusSnapshot } from "@idhazh/harvest-corpus/snapshot";
import type { PublisherBaseGit } from "./publisher-base-git";

export async function stageCorpusBaseline(input: {
  root: string;
  git: PublisherBaseGit;
  settings: CorpusSettings;
  signal: AbortSignal;
}) {
  const { git, settings, signal } = input;
  const manifestPath = `${settings.dataset_root}/${CORPUS_MANIFEST_NAME}`;
  const entry = await git.entry(manifestPath);
  if (entry === null) throw new Error("Committed corpus manifest is absent");
  const manifest = await git.read(entry, Math.min(settings.max_snapshot_bytes, git.limits.maxFileBytes));
  const partPath = (sha256: string) => `${settings.dataset_root}/${corpusPartPath(sha256)}`;
  async function readParts(parts: readonly CorpusSnapshot["parts"][number][]) {
    const paths = parts.map(part => partPath(part.sha256));
    const entries = await git.entries(paths);
    const sizes = new Map<string, number>();
    const names = paths.map((path, index) => {
      const part = entries.get(path);
      if (part === undefined || part === null) throw new Error("Committed corpus part is absent");
      sizes.set(part.oid, parts[index]!.bytes);
      return part;
    });
    const blobs = await git.readMany(names, settings.max_part_bytes, sizes);
    return new Map(parts.map((part, index) => [part.sha256, blobs.get(names[index]!.oid)!]));
  }
  let parts: ReturnType<typeof readParts> | undefined;
  const baseline = await verifyCorpusSnapshot(manifest,
    async (sha256, _, names) => (await (parts ??= readParts(names))).get(sha256)!,
    settings, signal);
  const write = async (path: string, bytes: Uint8Array) => {
    signal.throwIfAborted();
    const target = join(input.root, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, bytes, { flag: "wx", mode: 0o600, signal });
  };
  await write(manifestPath, manifest);
  for (const part of baseline.parts) await write(partPath(part.sha256), part.bytes);
}
