/** With which committed settings, prompts and examples does Thinkle run? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ThinkleExamplesSchema, type ThinkleExample } from "@idhazh/common-contracts/config-files/thinkle-examples";
import { ThinkleSettingsSchema, type ThinkleSettings } from "@idhazh/common-contracts/config-files/thinkle-settings";

export type ThinkleConfig = Readonly<{
  settings: ThinkleSettings;
  prompts: Readonly<Record<keyof ThinkleSettings["prompts"], string>>;
  examples: readonly ThinkleExample[];
}>;

export async function loadThinkleConfig(root: string): Promise<ThinkleConfig> {
  const read = (file: string) => readFile(join(root, "config", file), "utf8");
  const settings = ThinkleSettingsSchema.parse(JSON.parse(await read("thinkle/settings.json")));
  const [screen, pick, world, write, judge, score, examples] = await Promise.all([
    read(settings.prompts.screen), read(settings.prompts.pick), read(settings.prompts.world), read(settings.prompts.write),
    read(settings.prompts.judge), read(settings.prompts.score), read(settings.examples_file),
  ]);
  return {
    settings,
    prompts: { screen, pick, world, write, judge, score },
    examples: ThinkleExamplesSchema.parse(JSON.parse(examples)).examples,
  };
}
