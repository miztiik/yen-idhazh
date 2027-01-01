/** Do the Curious chat model strategy and every model file it names make a ladder? */
import { onnxModelFile } from "@idhazh/common-contracts/config-files/onnx-model";
import { buildChatSettings } from "../../../../packages/curious-chat/src/build-chat-settings";
import { ModelStrategySchema } from "../../../../packages/curious-chat/src/declare-chat-models";
import { type ConfigCheck, hold } from "../declare-config-check";

const SETTINGS = "curious-chat/settings.json";
const STRATEGY = "curious-chat/model-strategy.json";
const modelFiles = (strategy: { automatic: string[]; also_offered: string[] }) =>
  [...strategy.automatic, ...strategy.also_offered].map(onnxModelFile);

export const chatModelCheck: ConfigCheck = {
  name: "chat models",
  // The strategy names the model files, so adding a model edits no code.
  async files(tree) {
    const strategy = ModelStrategySchema.safeParse(await tree.json(STRATEGY));
    return strategy.success ? [STRATEGY, ...modelFiles(strategy.data)] : [STRATEGY];
  },
  async run(tree) {
    const strategy = await hold(tree, STRATEGY, ModelStrategySchema);
    const files = [SETTINGS, STRATEGY, ...modelFiles(strategy)];
    const read = new Map(await Promise.all(files.map(async file => [file, await tree.json(file)] as const)));
    buildChatSettings(file => read.get(file));
  },
};
