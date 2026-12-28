/** Which vectors does the job-local text encoder return for a caller's texts? */
import { join } from "node:path";
import type { OperationMetadata } from "@idhazh/common-contracts";
import {
  deriveVectorCacheKey, readStoryVectorCache, writeStoryVectorCache,
} from "../../cluster-stories/src/cache-story-vectors";
import { readEncoderBinding, verifyClusterEncoder } from "../../cluster-stories/src/read-cluster-encoder";
import type { TrackTopicsSettings } from "./declare-topic-settings";

const WRITE_EVERY = 25;

export async function createStoryEncoder(input: {
  root: string;
  settings: TrackTopicsSettings;
  bindingFile: string;
  signal: AbortSignal;
}) {
  const { settings } = input;
  const binding = await readEncoderBinding(input.root, settings.encoder.preset_file, input.bindingFile);
  const encoder = await verifyClusterEncoder(input.root, binding, input.signal);
  const batchTexts = Math.min(settings.encoder.batch_texts, encoder.batchTexts);
  const cacheDir = join(input.root, settings.encoder.cache_dir);
  return {
    identity: binding.encoder,
    /** Caches vectors made elsewhere, such as the snapshot's, so encode() returns them instead of running the model. */
    async remember(texts: readonly string[], vectors: readonly (readonly number[])[]): Promise<void> {
      await writeStoryVectorCache(cacheDir, settings.encoder.cache_entries, binding.encoder, [], new Map(
        texts.map((text, index) => [deriveVectorCacheKey(binding.encoder, "full", text), vectors[index]!])));
    },
    /** One vector per text, or null for a text the encoder skipped. */
    async encode(texts: readonly string[], operation: OperationMetadata, signal: AbortSignal) {
      const keys = texts.map(text => deriveVectorCacheKey(binding.encoder, "full", text));
      const cached = await readStoryVectorCache(cacheDir, settings.encoder.cache_entries, binding.encoder, keys);
      const vectors: (number[] | null)[] = keys.map(key => cached.has(key) ? [...cached.get(key)!] : null);
      const pending = keys.map((_, index) => index).filter(index => !cached.has(keys[index]!));
      let fresh = new Map<string, number[]>();
      for (let start = 0, batch = 0; start < pending.length; start += batchTexts, batch++) {
        signal.throwIfAborted();
        const indexes = pending.slice(start, start + batchTexts);
        const results = await encoder.encode(
          indexes.map(index => texts[index]!), operation, signal, settings.limits.encode_timeout_ms);
        results.forEach((result, position) => {
          if (result.status !== "encoded") return;
          const index = indexes[position]!;
          vectors[index] = result.vector;
          fresh.set(keys[index]!, result.vector);
        });
        if ((batch + 1) % WRITE_EVERY === 0) {
          await writeStoryVectorCache(cacheDir, settings.encoder.cache_entries, binding.encoder, [], fresh);
          fresh = new Map();
        }
      }
      await writeStoryVectorCache(cacheDir, settings.encoder.cache_entries, binding.encoder, [...cached.keys()], fresh);
      return vectors;
    },
  };
}
export type StoryEncoder = Awaited<ReturnType<typeof createStoryEncoder>>;
