/** How does one request become audio with its measurements? */
import { SPEECH_API_VERSION, SpeechRefusal } from "./declare-speech-contracts";
import type { SynthesizeRequest, SynthesizeResponse } from "./declare-speech-contracts";
import { encodeChunks } from "./encode-phonemes";
import { encodeWav } from "./encode-wav";
import { applyGain, joinSentences } from "./join-audio";
import { createModelLoader } from "./load-speech-model";
import type { SpeechConfig } from "./load-speech-config";
import { measureSignal } from "./measure-signal";

export function createSpeechSynthesizer(config: SpeechConfig) {
  const loader = createModelLoader(config);
  let queue: Promise<unknown> = Promise.resolve();

  async function speak(request: SynthesizeRequest): Promise<SynthesizeResponse> {
    const loaded = await loader.load(request.model);
    const voice = loaded.model.voices[request.voice];
    if (!voice) throw new SpeechRefusal("UNKNOWN_VOICE");
    const phonemize = loaded.phonemizers.get(voice.phonemes)!;

    const started = performance.now();
    const { tokens, guessed } = phonemize(request.text);
    const chunks = encodeChunks(tokens, loaded.vocabulary, loaded.model.max_phonemes);
    if (!chunks.length) throw new SpeechRefusal("NOTHING_TO_SAY");
    const phonemized = performance.now();
    const parts: Float32Array[] = [];
    let firstChunkMs = 0;
    for (const chunk of chunks) {
      parts.push(await loaded.engine.synthesize({ voice: request.voice, chunk, speed: request.speed, seed: request.seed }));
      firstChunkMs ||= performance.now() - started;
    }
    const synthesized = performance.now();

    const sampleRate = loaded.model.sample_rate;
    let audio = joinSentences(parts, sampleRate, "join" in voice ? voice.join : undefined);
    if ("gain_db" in voice && voice.gain_db !== undefined) audio = applyGain(audio, voice.gain_db);
    const signal = measureSignal(audio, sampleRate, config.settings.silence_dbfs);
    const totalMs = performance.now() - started;
    const words = request.text.split(/\s+/u).length;

    return {
      version: SPEECH_API_VERSION,
      model: {
        id: request.model, repo: loaded.model.repo, commit: loaded.commit, license: loaded.model.license,
        engine: loaded.model.engine, bytes: loaded.bytes,
      },
      voice: { id: request.voice, gender: voice.gender, accent: voice.accent },
      speed: request.speed,
      audio: { format: "wav", sample_rate: sampleRate, base64: Buffer.from(encodeWav(audio, sampleRate)).toString("base64") },
      metrics: {
        characters: request.text.length,
        words,
        phonemes: chunks.reduce((total, chunk) => total + chunk.ids.length - 2, 0),
        chunks: chunks.length,
        guessed_words: guessed,
        model_load_ms: loaded.load_ms,
        phonemize_ms: phonemized - started,
        synthesis_ms: synthesized - phonemized,
        first_chunk_ms: firstChunkMs,
        total_ms: totalMs,
        times_faster_than_real_time: signal.duration_s / (totalMs / 1000),
        words_per_minute: signal.duration_s ? words / (signal.duration_s / 60) : 0,
        signal,
      },
    };
  }

  return {
    heldModel: loader.heldModel,
    // Requests take turns, so no request swaps the model another is speaking with, and each reading is its own.
    synthesize(request: SynthesizeRequest): Promise<SynthesizeResponse> {
      const turn = queue.then(() => speak(request));
      queue = turn.catch(() => {});
      return turn;
    },
    async close(): Promise<void> {
      await queue;
      await loader.release();
    },
  };
}
