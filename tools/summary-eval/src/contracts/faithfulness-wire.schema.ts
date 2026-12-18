/** Bind summary evaluation to the shared faithfulness wire contract and declared settings. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_FAITHFULNESS_SETTINGS_PATH, parseFaithfulnessSettings,
} from "@idhazh/common-contracts/faithfulness/settings";
import type { FaithfulnessSettings } from "@idhazh/common-contracts/faithfulness/settings";

export * from "@idhazh/common-contracts/faithfulness/evaluation";
export {
  EVALUATE_VERSION as FAITHFULNESS_EVALUATE_VERSION,
  LEASE_HEADER as FAITHFULNESS_LEASE_HEADER,
} from "@idhazh/common-contracts/faithfulness/evaluation";
export { DEFAULT_FAITHFULNESS_SETTINGS_PATH };
export type FaithfulnessCallerSettings = FaithfulnessSettings;
export const DEFAULT_FAITHFULNESS_ASSETS_PATH = "backend/var/faithfulness-scorer/verified-assets.json";

export function loadFaithfulnessCallerSettings(root: string): FaithfulnessCallerSettings {
  return parseFaithfulnessSettings(
    JSON.parse(readFileSync(join(root, DEFAULT_FAITHFULNESS_SETTINGS_PATH), "utf8")),
  );
}
