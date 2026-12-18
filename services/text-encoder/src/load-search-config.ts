/** Which committed settings, model identity and verified model files does the search encoder serve? */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  MODEL_METADATA_FILENAME, SearchModelConfigSchema, SearchModelMetadataSchema, SearchSettingsSchema,
} from "./declare-search-contracts";
import type { SearchSettings } from "./declare-search-contracts";
import { verifySearchAssets } from "./verify-search-assets";

export const SEARCH_SETTINGS_PATH = "config/text-encoder/search-settings.json";
export const SEARCH_MODEL_CONFIG_PATH = "config/idhazh.json";

export interface SearchModelFiles {
  id: string;
  directory: string;
  modelFile: string;
  tokenizerFile: string;
  // The largest token cap a request may name, read from the model's own verified config.json.
  capacity: number;
  weightsSha256: string;
}
export interface SearchConfig {
  root: string;
  settings: SearchSettings;
  model: SearchModelFiles;
}

const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, "utf8"));

export async function loadSearchConfig(
  options: { root?: string; onVerifying?: (settings: SearchSettings) => void } = {},
): Promise<SearchConfig> {
  const root = resolve(options.root ?? process.cwd());
  const [settings, committed] = await Promise.all([
    readJson(join(root, SEARCH_SETTINGS_PATH)).then(value => SearchSettingsSchema.parse(value)),
    readJson(join(root, SEARCH_MODEL_CONFIG_PATH)).then(value => SearchModelConfigSchema.parse(value)),
  ]);
  const encoding = committed.classification_encoding;
  const directory = join(root, encoding.asset_directory);
  options.onVerifying?.(settings);
  await verifySearchAssets(directory, encoding.model_digests);
  const metadata = SearchModelMetadataSchema.parse(await readJson(join(directory, MODEL_METADATA_FILENAME)));
  return {
    root, settings,
    model: {
      id: encoding.model_id, directory, modelFile: encoding.model_file, tokenizerFile: encoding.tokenizer_file,
      capacity: metadata.max_position_embeddings,
      // The contract requires the digest map to name the model file.
      weightsSha256: encoding.model_digests[encoding.model_file]!,
    },
  };
}
