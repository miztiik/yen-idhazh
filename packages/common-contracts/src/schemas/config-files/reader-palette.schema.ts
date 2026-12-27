/** Which reading-card label colours and OKLCH ramps may config/appearance.json declare? */
import { z } from "zod";
import { reject } from "../primitives";
import { CONFIDENCE_RAMP } from "./confidence-ramp";

const Hex = z.string().regex(/^#[0-9a-f]{6}$/);
const Tone = z.strictObject({ bg: Hex, text: Hex, border: Hex })
  .refine((tone) => tone.bg !== tone.text, "pill tone bg and text must differ");
const StancePair = z.strictObject({ a: Tone, b: Tone }).refine(
  ({ a, b }) => a.bg !== b.bg && a.text !== b.text, "opposing stance poles must use distinct bg and text colors",
);
const Sentiment = z.strictObject({ positive: Tone, negative: Tone, neutral: Tone }).refine((roles) => {
  const tones = Object.values(roles);
  return new Set(tones.map((tone) => tone.bg)).size === 3 && new Set(tones.map((tone) => tone.text)).size === 3;
}, "sentiment roles must use distinct bg and text colors");

const Lightness = z.number().gt(0).lt(1);
const Chroma = z.number().min(0).max(0.25);
const Ramp = z.strictObject({
  count: z.int().min(6).max(24),
  hue_start_deg: z.number().min(0).lt(360),
  hue_step_deg: z.number().gt(0).lt(360),
  bg_lightness: Lightness,
  bg_chroma: Chroma,
  text_lightness: Lightness,
  text_chroma: Chroma,
  min_text_contrast: z.number().min(4.5).max(12),
  min_surface_contrast: z.number().min(1).max(5),
}).refine((ramp) => ramp.bg_lightness !== ramp.text_lightness, "bg_lightness and text_lightness must differ");

const Theme = z.strictObject({
  sentiment: Sentiment,
  stance_pairs: z.array(StancePair).min(5).max(12),
  label_ramp: Ramp,
  source_ramp: Ramp,
}).superRefine((theme, ctx) => {
  const texts = theme.stance_pairs.flatMap((pair) => [pair.a.text, pair.b.text]);
  if (new Set(texts).size !== texts.length) reject(ctx, "stance_pairs must give each pole its own text colour", ["stance_pairs"]);
});

export const ReaderPaletteSchema = z.strictObject({ light: Theme, dark: Theme }).superRefine((palette, ctx) => {
  for (const mode of ["light", "dark"] as const) {
    const theme = palette[mode];
    const tones = [...Object.values(theme.sentiment), ...theme.stance_pairs.flatMap((pair) => [pair.a, pair.b])];
    const ramp: readonly string[] = CONFIDENCE_RAMP[mode];
    if (tones.some((tone) => Object.values(tone).some((colour) => ramp.includes(colour)))) {
      reject(ctx, "must not reuse confidence ramp colors", [mode]);
    }
  }
  const { light, dark } = palette;
  if (light.sentiment.positive.bg === dark.sentiment.positive.bg) {
    reject(ctx, "light and dark must define distinct theme grounds", ["dark", "sentiment", "positive", "bg"]);
  }
  if (light.stance_pairs.length !== dark.stance_pairs.length) {
    reject(ctx, "light and dark must declare equal stance_pairs counts", ["dark", "stance_pairs"]);
  }
  for (const ramp of ["label_ramp", "source_ramp"] as const) {
    if (light[ramp].count !== dark[ramp].count) reject(ctx, `light and dark must declare equal ${ramp} counts`, ["dark", ramp]);
  }
});
