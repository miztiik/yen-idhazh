/** Which models can this device choose between, and which build would each load? */
import type { LadderStep } from "./declare-chat-config";
import type { PlannedStep } from "./plan-model-ladder";

export interface ModelChoice {
  repo: string;
  name: string;
  /** The model's first build this device may try; for a model with none, the build that closed the tab. */
  step: LadderStep;
  /** Whether this device may try any build. */
  usable: boolean;
  /** A build closed the tab on an earlier visit. */
  crashed: boolean;
  /** Only a processor build, on a device whose GPU can run another model. */
  slower: boolean;
}

/** One choice per model, in plan order; a model this device cannot run is left out. */
export function listModelChoices(plan: readonly PlannedStep[]): ModelChoice[] {
  const gpu = plan.some(planned => planned.passedOver === null && planned.step.device === "webgpu");
  return [...new Set(plan.map(planned => planned.step.repo))].flatMap(repo => {
    const builds = plan.filter(planned => planned.step.repo === repo);
    const usable = builds.find(planned => planned.passedOver === null)?.step;
    const died = builds.find(planned => planned.passedOver?.outcome === "tab_died")?.step;
    const step = usable ?? died;
    if (!step) return [];
    return [{
      repo, name: step.name, step, usable: usable !== undefined, crashed: died !== undefined,
      slower: gpu && step.device === "wasm",
    }];
  });
}
