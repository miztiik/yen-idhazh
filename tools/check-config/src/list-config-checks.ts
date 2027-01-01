/** Which committed config files are there, and which check holds each one? */
import type { ConfigCheck } from "./declare-config-check";
import type { ConfigTree } from "./read-config-tree";
import { appConfigCheck } from "./checks/check-app-config";
import { appearanceConfigCheck } from "./checks/check-appearance-config";
import { browserSpeechConfigCheck } from "./checks/check-browser-speech-config";
import { chatModelCheck } from "./checks/check-chat-models";
import { consoleRouteCheck } from "./checks/check-console-routes";
import { councilCheck } from "./checks/check-council";
import { gardenerCheck } from "./checks/check-gardener";
import { judgeCheck } from "./checks/check-judges";
import { ledgerRegistryCheck } from "./checks/check-ledger-registry";
import { modelCallerCheck } from "./checks/check-model-callers";
import { modelPresetCheck } from "./checks/check-model-presets";
import { onnxServingCheck } from "./checks/check-onnx-serving";
import { pageCeilingCheck } from "./checks/check-page-ceilings";
import { promptCheck } from "./checks/check-prompts";
import { serviceSettingsCheck } from "./checks/check-service-settings";
import { sharePreviewsCheck } from "./checks/check-share-previews";
import { sourceRegistryCheck } from "./checks/check-source-registries";
import { studySettingsCheck } from "./checks/check-study-settings";
import { textServiceCheck } from "./checks/check-text-services";

/** A config file no check lists is refused when a change adds or edits it; nothing walks config/. */
export const CONFIG_CHECKS: readonly ConfigCheck[] = [
  appConfigCheck, appearanceConfigCheck, browserSpeechConfigCheck,
  sourceRegistryCheck, ledgerRegistryCheck, pageCeilingCheck,
  modelPresetCheck, gardenerCheck, councilCheck, judgeCheck, serviceSettingsCheck, textServiceCheck,
  modelCallerCheck, studySettingsCheck, promptCheck, consoleRouteCheck, chatModelCheck, sharePreviewsCheck,
  onnxServingCheck,
];

export async function listConfigFiles(tree: ConfigTree): Promise<string[]> {
  return (await Promise.all(CONFIG_CHECKS.map((check) => check.files(tree)))).flat();
}

/** One line for each check that refused; every check runs, so one run shows every refusal. */
export async function runConfigChecks(tree: ConfigTree): Promise<string[]> {
  const refusals: string[] = [];
  for (const check of CONFIG_CHECKS) {
    try { await check.run(tree); }
    catch (error) { refusals.push(`${check.name}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  return refusals;
}
