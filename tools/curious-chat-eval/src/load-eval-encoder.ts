/** Which encoder does the evaluation embed text with: the committed one that built the search vectors? */
import { join } from "node:path";
import type { Embed } from "@idhazh/curious-chat/check-answer";
import { loadSentenceEncoder } from "@idhazh/curious-chat/load-sentence-encoder";
import { z } from "zod";

const Settings = z.looseObject({
  classification_encoding: z.looseObject({ asset_directory: z.string(), max_tokens: z.int().positive() }),
});

/** The committed encoder, embedding text as the search vectors were built. */
export async function loadEvalEncoder(root: string): Promise<Embed> {
  const settings = Settings.parse(await Bun.file(join(root, "config", "idhazh.json")).json());
  const { asset_directory, max_tokens } = settings.classification_encoding;
  return loadSentenceEncoder(join(root, asset_directory), max_tokens, env => {
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
  });
}
