/** Does the digest's run think: its model preset's own declaration, or what `summarizer_reasoning` says instead? */
import type { SummarizerReasoning } from "@idhazh/common-contracts/summarizer-reasoning";

/**
 * Absent leaves it to the preset, exactly as before the setting existed: the run thinks when the preset declares
 * `thinking_close`. `off` never thinks and `on` does, but `on` against a preset that declares none is refused by name
 * instead of run with thinking off: a setting that says one thing while the requests do another is the defect, and nothing
 * downstream would show it. `choose_digest_thinking_close` in `backend/idhazh/contracts/knobs/summarizer_reasoning.py` is
 * the Python copy, and each language's test holds the refusal's words equal.
 *
 * The judges keep their own refusal: it names their own setting, and a judge's setting is never optional.
 */
export function decideDigestThinking(input: {
  summarizerReasoning: SummarizerReasoning | undefined;
  presetThinks: boolean;
  modelsFile: string;
}): boolean {
  const { summarizerReasoning: setting } = input;
  if (setting === undefined) return input.presetThinks;
  if (setting.mode === "off") return false;
  if (!input.presetThinks) {
    throw new Error(
      `The digest sets summarizer_reasoning.mode "on", but ${input.modelsFile} declares no thinking_close, `
      + 'so its model cannot think. Remove summarizer_reasoning, set its mode "off", or name a preset that declares thinking_close.',
    );
  }
  return true;
}
