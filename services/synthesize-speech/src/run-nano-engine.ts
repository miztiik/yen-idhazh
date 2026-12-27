/** How does nano-edge-tts, split into three graphs, speak one chunk in one voice? */
import { InferenceSession, Tensor } from "onnxruntime-node";
import type { SpeechEngine } from "./declare-speech-engine";
import { drawBreathNoise, drawCreakCurve } from "./draw-decoder-noise";
import { readSafetensors } from "./read-safetensors";

// Fixed by the exported decoder graph: two pitch values per feature frame, 300 samples per pitch value.
const SAMPLES_PER_PITCH_VALUE = 300;

type Graphs = Record<"text_encoder" | "text_frames" | "decoder", { file: string }>;

const int64 = (values: number[]) => new Tensor("int64", BigInt64Array.from(values, value => BigInt(value)), [1, values.length]);
const float32 = (values: Float32Array, shape: number[]) => new Tensor("float32", values, shape);

export async function createNanoEngine(
  input: { graphs: Graphs; stylesFile: string; sampleRate: number },
  resolve: (file: string) => string,
  options: InferenceSession.SessionOptions,
): Promise<SpeechEngine> {
  const open = (graph: keyof Graphs) => InferenceSession.create(resolve(input.graphs[graph].file), options);
  const [textEncoder, textFrames, decoder] = await Promise.all([open("text_encoder"), open("text_frames"), open("decoder")]);
  const styles = readSafetensors(await Bun.file(resolve(input.stylesFile)).bytes());
  return {
    async synthesize({ voice, chunk, speed, seed }) {
      const pack = styles.get(voice);
      if (!pack) throw new Error(`The styles file has no voice ${voice}`);
      const [rows, width] = pack.shape as [number, number];
      // Kokoro voices hold one style vector per phoneme count.
      const row = Math.min(Math.max(chunk.ids.length - 3, 0), rows - 1);
      const style = float32(pack.data.slice(row * width, (row + 1) * width), [1, width]);
      const encoded = await textEncoder.run({
        ids: int64(chunk.ids), tags: int64(chunk.tags), style, speed: float32(Float32Array.of(speed), [1]),
      });
      const frames = Number((encoded.dur!.data as BigInt64Array).reduce((sum, value) => sum + value, 0n));
      const framed = await textFrames.run({
        hidden: encoded.hidden!, feat: encoded.feat!, dur: encoded.dur!, style,
        frames: float32(new Float32Array(frames), [frames]),
      });
      const samples = framed.f0!.dims[1]! * SAMPLES_PER_PITCH_VALUE;
      const { audio } = await decoder.run({
        asr: framed.asr!, f0: framed.f0!, energy: framed.energy!, style,
        noise: float32(drawBreathNoise(samples, seed), [1, samples]),
        jitter: float32(drawCreakCurve(samples, input.sampleRate), [1, samples]),
      });
      return Float32Array.from(audio!.data as Float32Array);
    },
    async release() {
      await Promise.all([textEncoder.release(), textFrames.release(), decoder.release()]);
    },
  };
}
