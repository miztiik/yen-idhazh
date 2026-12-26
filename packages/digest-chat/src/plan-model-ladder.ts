/** Which model steps does this device try, and in what order? */
import type { BrowserChatSettings, LadderStep } from "./declare-chat-config";
import type { DeviceReport, LoadAttempt } from "./declare-chat-export";

export interface PlannedStep {
  step: LadderStep;
  /** Set when this device does not try the step. */
  passedOver: { outcome: "skipped" | "tab_died"; reason: string } | null;
}

export function planModelLadder(
  settings: Pick<BrowserChatSettings, "ladder" | "start_step_on_phones">,
  device: DeviceReport,
  crashed: ReadonlySet<string>,
): PlannedStep[] {
  const start = device.mobile ? settings.ladder.findIndex(step => step.id === settings.start_step_on_phones) : 0;
  return settings.ladder.map((step, index) => {
    const shortfall = index < start ? `phones start at ${settings.start_step_on_phones}` : findShortfall(step, device);
    if (shortfall !== null) return { step, passedOver: { outcome: "skipped", reason: shortfall } };
    if (!crashed.has(step.id)) return { step, passedOver: null };
    const reason = "the tab closed while loading this model on an earlier visit";
    return { step, passedOver: { outcome: "tab_died", reason } };
  });
}

function findShortfall(step: LadderStep, device: DeviceReport): string | null {
  if (step.device !== "webgpu") return null;
  if (!device.webgpu) return "this browser has no WebGPU";
  if (step.needs_shader_f16 && !device.shader_f16) return "the GPU has no 16-bit float support (shader-f16)";
  if (step.gpu_block_bytes <= device.max_binding_bytes) return null;
  const megabytes = (bytes: number) => Math.round(bytes / 1e6);
  return `the GPU binds at most ${megabytes(device.max_binding_bytes)} MB at once; `
    + `this model needs ${megabytes(step.gpu_block_bytes)} MB`;
}

/** The next step to load after those already tried; null when none is left. */
export function nextLadderStep(plan: readonly PlannedStep[], tried: readonly LoadAttempt[]): LadderStep | null {
  const done = new Set(tried.map(attempt => attempt.step_id));
  return plan.find(planned => planned.passedOver === null && !done.has(planned.step.id))?.step ?? null;
}

/** What each step did, in ladder order, up to the one that loaded. */
export function listLoadAttempts(plan: readonly PlannedStep[], tried: readonly LoadAttempt[]): LoadAttempt[] {
  const results = new Map(tried.map(attempt => [attempt.step_id, attempt]));
  const listed: LoadAttempt[] = [];
  for (const { step, passedOver } of plan) {
    const attempt = passedOver ? { step_id: step.id, ...passedOver, ms: null } : results.get(step.id);
    if (attempt) listed.push(attempt);
    if (attempt?.outcome === "ready") break;
  }
  return listed;
}
