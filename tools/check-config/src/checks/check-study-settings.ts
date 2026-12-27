/** Do the files a study or the test suite reads, but no service does, keep their contracts? */
import { CanaryDaySchema } from "@idhazh/common-contracts/config-files/canary-day";
import { EncoderComparisonSchema } from "@idhazh/common-contracts/config-files/encoder-comparison";
import { StoryDatasetPolicySchema } from "@idhazh/common-contracts/config-files/story-dataset";
import { type ConfigCheck, hold } from "../declare-config-check";

export const studySettingsCheck: ConfigCheck = {
  name: "study and test settings",
  files: () => ["story-dataset.json", "encoder-comparison.json", "canary.json"],
  async run(tree) {
    await hold(tree, "story-dataset.json", StoryDatasetPolicySchema);
    await hold(tree, "encoder-comparison.json", EncoderComparisonSchema);
    await hold(tree, "canary.json", CanaryDaySchema);
  },
};
