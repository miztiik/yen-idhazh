/** Read a bounded corpus from the exact Git base chosen for publication. */
import type { PublisherBaseGit } from "@idhazh/data-delivery/publication-base-git";
import { corpusStorageLimits } from "./load-corpus-settings";
import type { CorpusSettings } from "./load-corpus-settings";
import { readRollingCorpus } from "./read-rolling-corpus";

export function readCorpusBase({ git, settings, signal }: {
  git: PublisherBaseGit; settings: CorpusSettings; signal: AbortSignal;
}) {
  return readRollingCorpus(async names => {
    const entries = await git.entries(names.map(name => `${settings.dataset_root}/${name}`));
    const blobs = await git.readMany([...entries.values()].flatMap(value => value === null ? [] : [value]),
      settings.max_part_bytes);
    const files = new Map<string, Uint8Array>();
    for (const name of names) {
      const entry = entries.get(`${settings.dataset_root}/${name}`);
      if (entry) files.set(name, blobs.get(entry.oid)!);
    }
    return files;
  }, corpusStorageLimits(settings), signal);
}
