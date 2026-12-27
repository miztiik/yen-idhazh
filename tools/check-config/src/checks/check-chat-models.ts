/** Do the Curious chat model strategy and every model file it names make a ladder? */
import { buildChatSettings } from "../../../../packages/curious-chat/src/build-chat-settings";
import { ModelStrategySchema } from "../../../../packages/curious-chat/src/declare-chat-models";
import { type ConfigCheck, hold } from "../declare-config-check";

const DIRECTORY = "curious-chat";
const STRATEGY = `${DIRECTORY}/model-strategy.json`;
const modelFiles = (strategy: { automatic: string[]; also_offered: string[] }) =>
  [...strategy.automatic, ...strategy.also_offered].map(id => `${DIRECTORY}/models/${id}.json`);

export const chatModelCheck: ConfigCheck = {
  name: "chat models",
  // The strategy names the model files, so adding a model edits no code.
  async files(tree) {
    const strategy = ModelStrategySchema.safeParse(await tree.json(STRATEGY));
    return strategy.success ? [STRATEGY, ...modelFiles(strategy.data)] : [STRATEGY];
  },
  async run(tree) {
    const strategy = await hold(tree, STRATEGY, ModelStrategySchema);
    const files = [`${DIRECTORY}/settings.json`, STRATEGY, ...modelFiles(strategy)];
    const read = new Map(await Promise.all(files.map(async file =>
      [file.slice(DIRECTORY.length + 1), await tree.json(file)] as const)));
    buildChatSettings(file => read.get(file));
  },
};
