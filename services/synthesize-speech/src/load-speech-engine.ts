/** Which files does one registered model need, and which engine runs it? */
import type { InferenceSession } from "onnxruntime-node";
import type { SpeechModel } from "./declare-model-registry";
import type { SpeechEngine } from "./declare-speech-engine";
import { createNanoEngine } from "./run-nano-engine";
import { createSingleGraphEngine } from "./run-single-graph-engine";

export function listModelFiles(model: SpeechModel): string[] {
  if (model.engine === "single-graph") {
    const voiceFiles = Object.values(model.voices).flatMap(voice => [voice.file, voice.style_file]);
    return [model.vocab_file, ...voiceFiles.filter(file => file !== undefined)];
  }
  return [model.vocab_file, model.styles_file, ...Object.values(model.graphs).flatMap(graph => [graph.file, graph.data])];
}

export function declareSessionOptions(threads: number): InferenceSession.SessionOptions {
  return { executionProviders: ["cpu"], ...(threads ? { intraOpNumThreads: threads } : {}) };
}

export function loadSpeechEngine(
  model: SpeechModel,
  resolve: (file: string) => string,
  options: InferenceSession.SessionOptions,
): Promise<SpeechEngine> {
  if (model.engine === "single-graph") return createSingleGraphEngine(model.voices, resolve, options);
  return createNanoEngine(
    { graphs: model.graphs, stylesFile: model.styles_file, sampleRate: model.sample_rate }, resolve, options,
  );
}
