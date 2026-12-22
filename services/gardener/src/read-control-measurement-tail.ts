/** How long may measuring a control task take beyond the task itself, from the machine listener's own committed waits? */
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";

/**
 * The most the owner waits for a measured task's reply beyond the task's own bound. A measured task starts the machine
 * listener, captures its opening fingerprint, records its row and stops the listener. Starting and recording each wait
 * at most the group's readiness wait; the capture, which nothing but the abort bounds, is given the same allowance; and
 * stopping takes the shutdown wait and two forced-exit allowances (the forced exit, and draining the listener's last
 * diagnostics). The tail is a ceiling the owner never waits for when measuring goes well.
 */
export async function readControlMeasurementTailMs(root: string): Promise<number> {
  const { supervision } = await loadHonoSettings(root, "machine");
  return 3 * supervision.readiness_timeout_ms + supervision.shutdown_timeout_ms + 2 * supervision.forced_exit_timeout_ms;
}
