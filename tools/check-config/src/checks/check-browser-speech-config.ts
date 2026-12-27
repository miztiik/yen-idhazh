/** Does the local browser speech page hold its runtime and cache settings to one contract? */
import { BrowserSpeechConfigSchema } from "@idhazh/common-contracts/config-files/browser-speech-config";
import { type ConfigCheck, hold, requireThat } from "../declare-config-check";

const FILE = "synthesize-speech/browser.json";

export const browserSpeechConfigCheck: ConfigCheck = {
  name: "browser speech config",
  files: () => [FILE],
  async run(tree) {
    const bytes = await tree.bytes(FILE);
    requireThat(bytes.every((byte) => byte < 128), FILE, "must be ASCII");
    await hold(tree, FILE, BrowserSpeechConfigSchema);
  },
};
