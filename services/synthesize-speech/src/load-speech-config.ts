/** Which committed settings and model registry does the speech service run with? */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ModelRegistrySchema } from "./declare-model-registry";
import type { ModelRegistry } from "./declare-model-registry";
import { SpeechSettingsSchema } from "./declare-speech-settings";
import type { SpeechSettings } from "./declare-speech-settings";

export const SPEECH_SETTINGS_PATH = "config/synthesize-speech/settings.json";
export const REPOSITORY_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

export type SpeechConfig = { settings: SpeechSettings; registry: ModelRegistry; cacheDir: string };

export async function loadSpeechConfig(root = REPOSITORY_ROOT): Promise<SpeechConfig> {
  const settings = SpeechSettingsSchema.parse(await Bun.file(join(root, SPEECH_SETTINGS_PATH)).json());
  const registry = ModelRegistrySchema.parse(await Bun.file(join(root, settings.models_file)).json());
  return { settings, registry, cacheDir: join(root, settings.cache_dir) };
}
