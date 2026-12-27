/** Which encoder recipe do the vectors one encoder writes under these settings carry? */
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";

export function nameVectorRecipe(
  settings: TrackTopicsSettings["encoder"],
  encoder: { dimensions: number; preset_sha256: string },
  precision: EncoderRecipe["precision"],
): EncoderRecipe {
  return {
    // The digest catches a preset edited in place, which would otherwise mix two models' vectors.
    preset: `${settings.preset_file}@${encoder.preset_sha256}`,
    event_prefix: settings.event_prefix,
    topic_prefix: settings.topic_prefix,
    dimensions: encoder.dimensions,
    precision,
  };
}

/** Vectors made under recipes that differ in any part are never compared. */
export const sameRecipe = (a: EncoderRecipe, b: EncoderRecipe) =>
  JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
