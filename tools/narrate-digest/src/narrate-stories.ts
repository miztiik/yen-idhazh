/** What does each story sound like from one model, with its female and male voices in turn? */
import { join } from "node:path";
import type { AssessResponse, SpeechModelsResponse, SynthesizeResponse } from "@idhazh/synthesize-speech/contracts";
import type { SpeechClient } from "./call-speech-api";
import type { Story } from "./select-stories";
import { writeNarration } from "./write-narration";

export type SpeechModelListing = SpeechModelsResponse["models"][number];
export type VoiceListing = SpeechModelListing["voices"][number];

export type Clip = {
  story: Story;
  narration: string;
  model: string;
  voice: VoiceListing;
  error: string | null;
  spoken: (Pick<SynthesizeResponse, "audio" | "metrics"> & { file: string; commit: string }) | null;
  assessment: AssessResponse | null;
};

export const describeError = (error: unknown) => (error instanceof Error ? error.message : "unknown error").slice(0, 300);

export async function narrateStories(
  client: SpeechClient, model: SpeechModelListing, stories: Story[], input: { speed: number; directory: string },
): Promise<Clip[]> {
  const clips: Clip[] = [];
  for (const [index, story] of stories.entries()) {
    const id = model.default_voices[index % model.default_voices.length]!;
    const voice = model.voices.find(entry => entry.id === id)!;
    const narration = writeNarration(story);
    const clip: Clip = { story, narration, model: model.id, voice, error: null, spoken: null, assessment: null };
    try {
      const reply = await client.synthesize({ model: model.id, voice: id, text: narration, speed: input.speed, seed: 0 });
      // Section, model and voice ids are validated names, never story text.
      const file = `clips/${story.section_id}-${model.id}-${id}.wav`;
      await Bun.write(join(input.directory, file), Buffer.from(reply.audio.base64, "base64"));
      clip.spoken = { audio: reply.audio, metrics: reply.metrics, file, commit: reply.model.commit };
    } catch (error) {
      clip.error = describeError(error);
    }
    clips.push(clip);
  }
  return clips;
}

export async function assessClips(client: SpeechClient, clips: Clip[]): Promise<void> {
  for (const clip of clips) {
    if (!clip.spoken) continue;
    try {
      clip.assessment = await client.assess({
        audio_base64: clip.spoken.audio.base64, text: clip.narration, phonemes: clip.voice.phonemes,
      });
    } catch (error) {
      clip.error = describeError(error);
    }
  }
}
