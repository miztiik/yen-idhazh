/** Read the verified manifest and its named parts from one fetched Git revision. */
import type { CorpusSettings } from "./load-corpus-settings";
import type { CorpusSnapshot } from "./declare-corpus-contracts";
import { CORPUS_MANIFEST_NAME, corpusPartPath, verifyCorpusSnapshot } from "./read-corpus-snapshot";
import type { PublisherBaseGit } from "@idhazh/data-delivery/publication-base-git";

export async function readCorpusBase(input: {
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
  return verifyCorpusSnapshot(manifest,
    async (sha256, _, names) => (await (parts ??= readParts(names))).get(sha256)!,
    settings, signal);
}
