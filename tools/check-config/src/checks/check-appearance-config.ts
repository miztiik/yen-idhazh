/** Does config/appearance.json declare every knob the site draws from, in ASCII and in agreement? */
import { AppearanceConfigSchema } from "@idhazh/common-contracts/config-files/appearance-config";
import { type ConfigCheck, hold, requireThat } from "../declare-config-check";

export const appearanceConfigCheck: ConfigCheck = {
  name: "appearance config",
  files: () => ["appearance.json"],
  async run(tree) {
    const bytes = await tree.bytes("appearance.json");
    requireThat(bytes.every((byte) => byte < 128), "appearance.json", "must be ASCII");
    await hold(tree, "appearance.json", AppearanceConfigSchema);
  },
};
