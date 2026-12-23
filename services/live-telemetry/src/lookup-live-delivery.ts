/** Can an automatic run reuse the last confirmed snapshot of these inputs? */
import { deliveryKey, sourceNames } from "./name-delivery-key";
import { readRemoteTip, validateLiveBranch } from "./push-live-snapshot";
import { readObjects } from "./read-git-objects";
import { readLiveSettings } from "./read-live-settings";
import { gitText } from "./run-git";
import type { GitRun } from "./run-git";
import { selectLiveInputs } from "./select-live-inputs";

export async function lookupLiveDelivery(target: Readonly<{ root: string; git: GitRun }>, today: string): Promise<string | null> {
  const settings = await readLiveSettings(target.root);
  await validateLiveBranch(target.git, settings.branch);
  const tip = await readRemoteTip(target.git, settings.branch);
  if (tip === null) return null;
  const inputs = await selectLiveInputs(target.root, settings, today);
  if (inputs.unreadableIndexes.length > 0) return null;
  const sources = sourceNames(inputs);
  const head = (await gitText(target.git, ["rev-parse", "--verify", "HEAD"])).trim();
  return deliveryKey(inputs, tip, sources, await readObjects(target.git, head, sources));
}
