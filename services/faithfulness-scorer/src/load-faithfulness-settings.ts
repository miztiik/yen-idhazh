/** How does the scorer load its committed settings? */
import { join } from "node:path";
import {
  DEFAULT_FAITHFULNESS_SETTINGS_PATH, parseFaithfulnessSettings,
} from "@idhazh/common-contracts/faithfulness/settings";
import type { FaithfulnessSettings } from "@idhazh/common-contracts/faithfulness/settings";

export * from "@idhazh/common-contracts/faithfulness/settings";

export async function loadFaithfulnessSettings(
  root: string,
  settingsPath = DEFAULT_FAITHFULNESS_SETTINGS_PATH,
): Promise<FaithfulnessSettings> {
  return parseFaithfulnessSettings(await Bun.file(join(root, settingsPath)).json());
}
