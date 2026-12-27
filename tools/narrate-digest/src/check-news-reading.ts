/** Does each model say the numbers, currencies, initialisms and names a news story holds? */
import type { SpeechClient } from "./call-speech-api";
import type { NewsReadingCase } from "./declare-narration-config";
import { describeError } from "./narrate-stories";
import type { SpeechModelListing } from "./narrate-stories";

export type ReadingResult = {
  case_id: string; category: string; model: string; said: boolean | null; transcript: string; error: string | null;
};

export async function checkNewsReading(
  client: SpeechClient, models: SpeechModelListing[], cases: NewsReadingCase[], speed: number,
): Promise<ReadingResult[]> {
  const results: ReadingResult[] = [];
  // Model by model, so each model is loaded once.
  for (const model of models) {
    const voice = model.voices.find(entry => entry.id === model.default_voices[0])!;
    for (const item of cases) {
      const result: ReadingResult = {
        case_id: item.id, category: item.category, model: model.id, said: null, transcript: "", error: null,
      };
      try {
        const spoken = await client.synthesize({ model: model.id, voice: voice.id, text: item.text, speed, seed: 0 });
        const judged = await client.assess({
          audio_base64: spoken.audio.base64, text: item.text, phonemes: voice.phonemes, spoken_forms: item.spoken_forms,
        });
        result.said = judged.said_as_expected;
        result.transcript = judged.transcript;
      } catch (error) {
        result.error = describeError(error);
      }
      results.push(result);
    }
  }
  return results;
}
