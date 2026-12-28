/** Does config/share-previews.json name every knob the share pages are built from, within bounds? */
import { SharePreviewsConfigSchema } from "@idhazh/common-contracts/config-files/share-previews-config";
import { type ConfigCheck, holdValue, requireThat } from "../declare-config-check";
import { findUnnamedKnobs } from "../find-unnamed-knobs";

export const sharePreviewsCheck: ConfigCheck = {
  name: "share previews",
  files: () => ["share-previews.json"],
  async run(tree) {
    const value = await tree.json("share-previews.json");
    holdValue("share-previews.json", SharePreviewsConfigSchema, value);
    const unnamed = findUnnamedKnobs(SharePreviewsConfigSchema, value);
    requireThat(unnamed.length === 0, "share-previews.json", `does not name ${unnamed.join(", ")}`);
  },
};
