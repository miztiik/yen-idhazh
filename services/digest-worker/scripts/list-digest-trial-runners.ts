/** Which runners does this dispatch start? Read off config, one entry per runner of each enabled test case. */
import { listDigestTrialRuns } from "../src/derive-digest-trial-matrix";
import { readDigestTrialPolicy } from "../src/read-digest-trial-policy";

if (import.meta.main) {
  // One compact line, because a step output is one line.
  process.stdout.write(`jobs=${JSON.stringify(listDigestTrialRuns(await readDigestTrialPolicy(process.cwd())))}\n`);
}
