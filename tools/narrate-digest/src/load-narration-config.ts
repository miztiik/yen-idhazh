/** Which committed settings and news-reading cases does a narration run use? */
import { join } from "node:path";
import { NarrationSettingsSchema, NewsReadingCasesSchema, SectionsSchema } from "./declare-narration-config";

export const NARRATION_SETTINGS_PATH = "config/narrate-digest/settings.json";

export async function loadNarrationConfig(root: string) {
  const read = async (path: string): Promise<unknown> => Bun.file(join(root, path)).json();
  const settings = NarrationSettingsSchema.parse(await read(NARRATION_SETTINGS_PATH));
  const { cases } = NewsReadingCasesSchema.parse(await read(settings.news_reading_file));
  const { sections } = SectionsSchema.parse(await read(settings.taxonomy_file));
  return { settings, cases, sections };
}
