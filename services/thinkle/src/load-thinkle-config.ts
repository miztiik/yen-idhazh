/** With which committed settings and prompts does Thinkle run? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ThinkleSettingsSchema, type ThinkleSettings } from "@idhazh/common-contracts/config-files/thinkle-settings";

export type ThinkleConfig = Readonly<{
  settings: ThinkleSettings;
  prompts: Readonly<Record<keyof ThinkleSettings["prompts"], string>>;
}>;

export async function loadThinkleConfig(root: string): Promise<ThinkleConfig> {
  const read = (file: string) => readFile(join(root, "config", file), "utf8");
  const settings = ThinkleSettingsSchema.parse(JSON.parse(await read("thinkle/settings.json")));
  const [screen, pick, write, judge, score] = await Promise.all([
    read(settings.prompts.screen), read(settings.prompts.pick), read(settings.prompts.write),
    read(settings.prompts.judge), read(settings.prompts.score),
  ]);
  return { settings, prompts: { screen, pick, write, judge, score } };
}
