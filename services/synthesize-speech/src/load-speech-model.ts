/** Which model is in memory, and what did loading it cost? */
import type { InferenceSession } from "onnxruntime-node";
import { z } from "zod";
import type { PhonemeDictionary, SpeechModel } from "./declare-model-registry";
import { SpeechRefusal } from "./declare-speech-contracts";
import type { SpeechEngine } from "./declare-speech-engine";
import type { Vocabulary } from "./encode-phonemes";
import { fetchModelFiles } from "./fetch-model-files";
import type { SpeechConfig } from "./load-speech-config";
import { listModelFiles, loadSpeechEngine } from "./load-speech-engine";
import { loadPhonemizer } from "./phonemize-text";
import type { Phonemizer } from "./phonemize-text";

export type LoadedModel = {
  model: SpeechModel; engine: SpeechEngine; vocabulary: Vocabulary; commit: string; bytes: number;
  phonemizers: Map<PhonemeDictionary, Phonemizer>;
};

const VocabularyFileSchema = z.object({
  vocab: z.record(z.string(), z.int()).optional(),
  model: z.object({ vocab: z.record(z.string(), z.int()) }).optional(),
  tags: z.record(z.string(), z.int()).optional(),
});

function readVocabulary(raw: unknown): Vocabulary {
  const file = VocabularyFileSchema.parse(raw);
  const ids = file.vocab ?? file.model?.vocab;
  if (ids?.[" "] === undefined) throw new Error("The model's vocabulary file names no phoneme ids");
  return { ids, ...(file.tags ? { tags: file.tags } : {}) };
}

export function createModelLoader(config: SpeechConfig) {
  const { threads } = config.settings;
  const options: InferenceSession.SessionOptions = {
    executionProviders: ["cpu"], ...(threads ? { intraOpNumThreads: threads } : {}),
  };
  const phonemizers = new Map<PhonemeDictionary, Promise<Phonemizer>>();
  let held: { id: string; loaded: LoadedModel } | undefined;

  async function phonemizer(dictionary: PhonemeDictionary) {
    let loading = phonemizers.get(dictionary);
    if (!loading) phonemizers.set(dictionary, loading = loadPhonemizer(dictionary));
    return [dictionary, await loading] as const;
  }

  async function open(model: SpeechModel): Promise<LoadedModel> {
    const files = await fetchModelFiles({
      repo: model.repo, revision: model.revision, files: listModelFiles(model), cacheDir: config.cacheDir,
    });
    const resolve = (file: string) => files.paths.get(file)!;
    const vocabulary = readVocabulary(await Bun.file(resolve(model.vocab_file)).json());
    const dictionaries = new Set(Object.values(model.voices).map(voice => voice.phonemes));
    const loaded = new Map(await Promise.all([...dictionaries].map(phonemizer)));
    const engine = await loadSpeechEngine(model, resolve, options);
    return { model, engine, vocabulary, commit: files.commit, bytes: files.bytes, phonemizers: loaded };
  }

  async function release() {
    const current = held;
    held = undefined;
    await current?.loaded.engine.release();
  }

  return {
    heldModel: () => held?.id ?? null,
    async load(id: string): Promise<LoadedModel & { load_ms: number }> {
      const model = config.registry.models[id];
      if (!model) throw new SpeechRefusal("UNKNOWN_MODEL");
      if (held?.id === id) return { ...held.loaded, load_ms: 0 };
      // One model at a time keeps memory bounded and gives each model its own readings.
      await release();
      const started = performance.now();
      held = { id, loaded: await open(model) };
      return { ...held.loaded, load_ms: performance.now() - started };
    },
    release,
  };
}
