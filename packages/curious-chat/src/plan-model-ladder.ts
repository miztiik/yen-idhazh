/** Which model steps does this device try, and in what order? */
import type { ChatPageSettings, LadderStep } from "./declare-chat-config";
import type { DeviceReport, LoadAttempt } from "./declare-chat-export";

export interface PlannedStep {
  step: LadderStep;
  /** Set when this device does not try the step. */
  passedOver: { outcome: "skipped" | "tab_died"; reason: string } | null;
}

export function planModelLadder(
  settings: Pick<ChatPageSettings, "ladder">,
  device: DeviceReport,
  crashed: ReadonlySet<string>,
): PlannedStep[] {
  return settings.ladder.map(step => {
    const shortfall = findShortfall(step, device);
    if (shortfall !== null) return { step, passedOver: { outcome: "skipped", reason: shortfall } };
    if (!crashed.has(step.id)) return { step, passedOver: null };
    const reason = "the tab closed while running this model on an earlier visit";
    return { step, passedOver: { outcome: "tab_died", reason } };
  });
}

function findShortfall(step: LadderStep, device: DeviceReport): string | null {
  if (device.mobile && !step.on_phones) return "not offered on phones";
  if (step.device !== "webgpu") return null;
  if (!device.webgpu) return "this browser has no WebGPU";
  if (step.needs_shader_f16 && !device.shader_f16) return "the GPU has no 16-bit float support (shader-f16)";
  if (step.gpu_block_bytes <= device.max_binding_bytes) return null;
  const megabytes = (bytes: number) => Math.round(bytes / 1e6);
  return `the GPU binds at most ${megabytes(device.max_binding_bytes)} MB at once; `
    + `this model needs ${megabytes(step.gpu_block_bytes)} MB`;
}

/** The step Automatic loads next: the first of its models the device may try that has not failed. */
export function targetStep(plan: readonly PlannedStep[], failed: ReadonlySet<string>): LadderStep | null {
  return plan.find(planned => planned.passedOver === null && planned.step.automatic && !failed.has(planned.step.id))
    ?.step ?? null;
}

/**
 * The step the next answer tries. `chosen` is the build of the reader's model, or null for Automatic. When the
 * next is tried by itself, a chosen model with no build left hands the question to Automatic.
 */
export function nextStep(
  plan: readonly PlannedStep[], failed: ReadonlySet<string>, chosen: LadderStep | null, retryNext: boolean,
): LadderStep | null {
  if (chosen && !(retryNext && failed.has(chosen.id))) return chosen;
  return targetStep(plan, failed) ?? chosen;
}

/** What this device passed over, then every load in the order it was tried. */
export function listLoadAttempts(plan: readonly PlannedStep[], tried: readonly LoadAttempt[]): LoadAttempt[] {
  const passed = plan.flatMap(({ step, passedOver }) =>
    (passedOver ? [{ step_id: step.id, ...passedOver, ms: null }] : []));
  return [...passed, ...tried];
}
