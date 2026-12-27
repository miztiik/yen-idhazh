/** Does spaCy hold its settings, and do text services name only committed encoder presets? */
import { z } from "zod";
import { TopicMetricsRegistrySchema } from "@idhazh/common-contracts/config-files/topic-metrics";
import { SpacyServiceSettingsSchema } from "../../../text-analysis-caller/src/contracts/spacy-wire.schema";
import { EncoderPresetSchema, EncoderSettingsSchema } from "../../../../services/text-encoder/src/declare-encoder-contracts";
import { SearchSettingsSchema } from "../../../../services/text-encoder/src/declare-search-contracts";
import { JoinScorerSettingsSchema } from "../../../../services/track-topics/src/declare-join-scorer";
import { loadQualitySettings } from "../../../../services/track-topics/src/declare-quality-settings";
import { loadTrackTopicsSettings } from "../../../../services/track-topics/src/declare-topic-settings";
import { type ConfigCheck, hold, requireThat } from "../declare-config-check";

const PRESETS = [
  "text-encoder/presets/embeddinggemma-2-onnx-fp32.json",
  "text-encoder/presets/embeddinggemma-2-unprefixed-onnx-fp32.json",
];
/** Every file that names an encoder preset, by its repository path. */
const PRESET_REFERENCES = {
  "text-encoder/settings.json": z.object({ default_preset_file: z.string() }).transform((file) => file.default_preset_file),
  "cluster-stories/presets/initial.json": z.object({ encoder_preset_file: z.string() })
    .transform((recipe) => recipe.encoder_preset_file),
  "track-topics.json": z.object({ encoder: z.object({ preset_file: z.string() }) })
    .transform((settings) => settings.encoder.preset_file),
};
const SCHEMAS = {
  "text-encoder/search-settings.json": SearchSettingsSchema,
  "text-encoder/settings.json": EncoderSettingsSchema,
  "topic-join-scorer.json": JoinScorerSettingsSchema,
};

export const textServiceCheck: ConfigCheck = {
  name: "text service settings",
  files: () => [
    "text-analysis/settings.json", ...Object.keys(SCHEMAS), ...PRESETS,
    "track-topics.json", "topic-quality.json", "topic-metrics.json",
  ],
  async run(tree) {
    await hold(tree, "text-analysis/settings.json", SpacyServiceSettingsSchema);
    for (const [file, schema] of Object.entries(SCHEMAS)) await hold<unknown>(tree, file, schema);
    for (const file of PRESETS) await hold(tree, file, EncoderPresetSchema);
    for (const [file, reference] of Object.entries(PRESET_REFERENCES)) {
      const preset = await hold(tree, file, reference);
      requireThat(PRESETS.some((listed) => preset === `config/${listed}`), file,
        `names ${preset}, which is not a committed encoder preset`);
    }
    await loadTrackTopicsSettings(tree.root);
    await loadQualitySettings(tree.root);
    await hold(tree, "topic-metrics.json", TopicMetricsRegistrySchema);
  },
};
