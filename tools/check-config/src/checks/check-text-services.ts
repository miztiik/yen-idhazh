/** Do the services that analyse text hold their settings, and name only committed encoder presets? */
import { z } from "zod";
import { TopicMetricsRegistrySchema } from "@idhazh/common-contracts/config-files/topic-metrics";
import { GlinerServiceSettingsSchema } from "../../../text-analysis-caller/src/contracts/gliner-wire.schema";
import { SpacyServiceSettingsSchema } from "../../../text-analysis-caller/src/contracts/spacy-wire.schema";
import { loadCallerSettings } from "../../../text-analysis-caller/src/contracts/caller-settings.schema";
import { glinerLabels } from "../../../text-analysis-caller/src/collect-results";
import { EncoderPresetSchema, EncoderSettingsSchema } from "../../../../services/text-encoder/src/declare-encoder-contracts";
import { SearchSettingsSchema } from "../../../../services/text-encoder/src/declare-search-contracts";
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
  "text-analysis/gliner/settings.json": GlinerServiceSettingsSchema,
  "text-encoder/search-settings.json": SearchSettingsSchema,
  "text-encoder/settings.json": EncoderSettingsSchema,
};

export const textServiceCheck: ConfigCheck = {
  name: "text service settings",
  files: () => [
    "text-analysis/caller.json", "text-analysis/settings.json", ...Object.keys(SCHEMAS), ...PRESETS,
    "track-topics.json", "topic-quality.json", "topic-metrics.json",
  ],
  async run(tree) {
    const spacy = await hold(tree, "text-analysis/settings.json", SpacyServiceSettingsSchema);
    loadCallerSettings(tree.root, glinerLabels(spacy));
    for (const [file, schema] of Object.entries(SCHEMAS)) await hold<unknown>(tree, file, schema);
    for (const file of PRESETS) await hold(tree, file, EncoderPresetSchema);
    for (const [file, reference] of Object.entries(PRESET_REFERENCES)) {
      const preset = await hold(tree, file, reference);
      requireThat(PRESETS.some((listed) => preset === `config/${listed}`), file,
        `names ${preset}, which is not a committed encoder preset`);
    }
    const { quality } = await loadTrackTopicsSettings(tree.root);
    await loadQualitySettings(tree.root);
    // The map report and the metric registry judge some measures alike, so their targets must agree.
    const reported: Partial<Record<string, { at_least?: number | undefined; at_most?: number | undefined }>> = quality.targets;
    const { metrics } = await hold(tree, "topic-metrics.json", TopicMetricsRegistrySchema);
    for (const metric of metrics) {
      const target = reported[metric.id];
      if (target === undefined) continue;
      requireThat(metric.target?.at_least === target.at_least && metric.target?.at_most === target.at_most,
        "topic-metrics.json", `${metric.id}'s target differs from config/track-topics.json quality.targets`);
    }
  },
};
