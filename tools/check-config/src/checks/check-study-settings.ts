/** Do the files a study or the test suite reads, but no service does, keep their contracts? */
import { CanaryDaySchema } from "@idhazh/common-contracts/config-files/canary-day";
import { EncoderComparisonSchema } from "@idhazh/common-contracts/config-files/encoder-comparison";
import { StoryDatasetPolicySchema } from "@idhazh/common-contracts/config-files/story-dataset";
import { TestMarksSchema } from "@idhazh/common-contracts/config-files/test-marks";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { type ConfigCheck, hold, holdValue, requireThat } from "../declare-config-check";

const Markers = z.object({ tool: z.object({ pytest: z.object({ ini_options: z.object({ markers: z.array(z.string()) }) }) }) });

export const studySettingsCheck: ConfigCheck = {
  name: "study and test settings",
  files: () => ["story-dataset.json", "encoder-comparison.json", "test-marks.json", "canary.json"],
  async run(tree) {
    await hold(tree, "story-dataset.json", StoryDatasetPolicySchema);
    await hold(tree, "encoder-comparison.json", EncoderComparisonSchema);
    await hold(tree, "canary.json", CanaryDaySchema);
    const { slow_threshold_seconds: seconds } = await hold(tree, "test-marks.json", TestMarksSchema);
    // The slow marker says the bound in words, so the two cannot drift apart.
    const manifest = Bun.TOML.parse(await readFile(join(tree.root, "pyproject.toml"), "utf8"));
    const slow = holdValue("test-marks.json", Markers, manifest).tool.pytest.ini_options.markers
      .find((marker) => marker.startsWith("slow:"));
    const phrase = seconds === 1 ? "a second" : `${seconds} seconds`;
    requireThat(slow?.includes(phrase) === true, "test-marks.json", `pyproject.toml's slow marker does not say "${phrase}"`);
  },
};
