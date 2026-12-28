/** Which encoder recipe does a topic map record, so a later run can tell whether its topic centres still apply? */
import type { Recipe } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { StoryEncoder } from "./encode-story-texts";

export function nameMapRecipe(settings: TrackTopicsSettings, identity: StoryEncoder["identity"]): Recipe {
  return {
    encoder_model: identity.model_id,
    encoder_revision: identity.revision,
    preset_sha256: identity.preset_sha256,
    topic_prefix: settings.encoder.topic_prefix,
    event_prefix: settings.encoder.event_prefix,
    settings_version: settings.version,
  };
}
