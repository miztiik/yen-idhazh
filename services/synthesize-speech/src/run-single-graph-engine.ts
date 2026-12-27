/** How does a one-graph Kokoro-style model (phoneme ids in, waveform out) speak one chunk? */
import { InferenceSession, Tensor } from "onnxruntime-node";
import type { SingleGraphVoice } from "./declare-model-registry";
import type { SpeechEngine } from "./declare-speech-engine";

// Fixed by the exported Kokoro graph's `style` input.
const STYLE_WIDTH = 256;

// Kokoro's ONNX recipe takes the row numbered by the chunk's phoneme count, the two pad ids not counted.
export function pickStyle(pack: Float32Array, phonemes: number): Float32Array {
  const row = Math.min(phonemes, pack.length / STYLE_WIDTH - 1);
  return pack.slice(row * STYLE_WIDTH, (row + 1) * STYLE_WIDTH);
}

export async function createSingleGraphEngine(
  voices: Record<string, SingleGraphVoice>,
  resolve: (file: string) => string,
  options: InferenceSession.SessionOptions,
): Promise<SpeechEngine> {
  const files = [...new Set(Object.values(voices).map(voice => voice.file))];
  const sessions = new Map(await Promise.all(files.map(async file =>
    [file, await InferenceSession.create(resolve(file), options)] as const)));
  const styles = new Map(await Promise.all(Object.entries(voices).map(async ([voice, spec]) => [
    voice, spec.style_file ? new Float32Array(await Bun.file(resolve(spec.style_file)).arrayBuffer()) : undefined,
  ] as const)));
  return {
    async synthesize({ voice, chunk, speed }) {
      const spec = voices[voice]!;
      const session = sessions.get(spec.file)!;
      const feeds: Record<string, Tensor> = {
        input_ids: new Tensor("int64", BigInt64Array.from(chunk.ids, id => BigInt(id)), [1, chunk.ids.length]),
        speed: new Tensor("float32", Float32Array.of(speed), [1]),
      };
      // A multi-voice file picks its speaker by number; a single-voice file has no such input.
      if (session.inputNames.includes("voice")) {
        if (spec.speaker === undefined) throw new Error(`Voice ${voice} needs a speaker number for this model`);
        feeds.voice = new Tensor("int64", BigInt64Array.of(BigInt(spec.speaker)), [1]);
      }
      if (session.inputNames.includes("style")) {
        const pack = styles.get(voice);
        if (!pack) throw new Error(`Voice ${voice} needs a style file for this model`);
        feeds.style = new Tensor("float32", pickStyle(pack, chunk.ids.length - 2), [1, STYLE_WIDTH]);
      }
      const { waveform } = await session.run(feeds);
      return Float32Array.from(waveform!.data as Float32Array);
    },
    async release() {
      await Promise.all([...sessions.values()].map(session => session.release()));
    },
  };
}
