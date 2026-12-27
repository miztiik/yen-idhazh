/** How well does one recording say its text? */
import { listSounds, compareSounds, containsSounds } from "./compare-transcript";
import { decodeWav } from "./decode-wav";
import { SPEECH_API_VERSION, SpeechRefusal } from "./declare-speech-contracts";
import type { AssessRequest, AssessResponse } from "./declare-speech-contracts";
import { fetchModelFiles } from "./fetch-model-files";
import { judgeSpeech } from "./judge-speech-quality";
import type { SpeechConfig } from "./load-speech-config";
import { declareSessionOptions } from "./load-speech-engine";
import { measureSignal } from "./measure-signal";
import type { Phonemizers } from "./phonemize-text";
import { loadNaturalnessRater, NATURALNESS_SAMPLE_RATE } from "./rate-naturalness";
import { loadTranscriber } from "./transcribe-speech";
import type { Transcriber } from "./transcribe-speech";

function readRecording(base64: string) {
  try {
    const bytes = Buffer.from(base64, "base64");
    return { original: decodeWav(bytes), speech: decodeWav(bytes, NATURALNESS_SAMPLE_RATE).samples };
  } catch {
    throw new SpeechRefusal("INVALID_AUDIO");
  }
}

export function createSpeechAssessor(config: SpeechConfig, phonemizers: Phonemizers) {
  const { assessment, silence_dbfs, threads } = config.settings;
  let transcriber: Promise<Transcriber> | undefined;
  let rater: ReturnType<typeof openRater> | undefined;

  async function openRater() {
    const { repo, revision, file } = assessment.naturalness_model;
    const files = await fetchModelFiles({ repo, revision, files: [file], cacheDir: config.cacheDir });
    const loaded = await loadNaturalnessRater({
      path: files.paths.get(file)!, maxSeconds: assessment.naturalness_max_seconds,
      options: declareSessionOptions(threads),
    });
    return { ...loaded, commit: files.commit };
  }

  // A failed load is forgotten, so one bad download does not fail every later recording.
  const loadOnce = <T>(held: Promise<T> | undefined, load: () => Promise<T>, forget: () => void) =>
    held ?? load().catch(error => {
      forget();
      throw error;
    });

  return {
    async assess(request: AssessRequest): Promise<AssessResponse> {
      const { original, speech } = readRecording(request.audio_base64);
      const phonemize = await phonemizers(request.phonemes);
      transcriber = loadOnce(transcriber, () => loadTranscriber({
        model: assessment.recogniser_model, revision: assessment.recogniser_revision,
        dtype: assessment.recogniser_dtype, cacheDir: config.cacheDir,
      }), () => { transcriber = undefined; });
      rater = loadOnce(rater, openRater, () => { rater = undefined; });
      const [recogniser, judge] = await Promise.all([transcriber, rater]);

      const started = performance.now();
      const transcript = await recogniser.transcribe(speech);
      const transcribed = performance.now();
      const naturalness = await judge.rate(speech);
      const rated = performance.now();

      const heard = listSounds(phonemize, transcript);
      const comparison = compareSounds(listSounds(phonemize, request.text), heard);
      const signal = measureSignal(original.samples, original.sampleRate, silence_dbfs);
      const wordsPerMinute = signal.duration_s ? request.text.split(/\s+/u).length / (signal.duration_s / 60) : 0;
      const spelled = { spellInitialisms: true };
      return {
        version: SPEECH_API_VERSION,
        transcript,
        ...comparison,
        said_as_expected: request.spoken_forms
          ? request.spoken_forms.some(form =>
            containsSounds(listSounds(phonemize, transcript, spelled), listSounds(phonemize, form, spelled)))
          : null,
        naturalness,
        words_per_minute: wordsPerMinute,
        signal,
        ...judgeSpeech(assessment.thresholds, {
          word_error_rate: comparison.word_error_rate, naturalness, words_per_minute: wordsPerMinute,
          clipped_share: signal.clipped_share, longest_pause_s: signal.longest_pause_s,
        }),
        recogniser: { model: assessment.recogniser_model, ms: transcribed - started },
        naturalness_model: { model: assessment.naturalness_model.repo, commit: judge.commit, ms: rated - transcribed },
      };
    },
    async close(): Promise<void> {
      await Promise.all([transcriber?.then(loaded => loaded.release()), rater?.then(loaded => loaded.release())]);
    },
  };
}
