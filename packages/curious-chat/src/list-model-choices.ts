/** Which models can this device choose between, and which build would each load? */
import type { LadderStep } from "./declare-chat-config";
import type { PlannedStep } from "./plan-model-ladder";

export interface ModelChoice {
  repo: string;
  name: string;
  /** The build choosing the model would load: its first that has not failed, else its first. */
  step: LadderStep;
  /** Whether this device may try any build. */
  usable: boolean;
  /** A build closed the tab on an earlier visit. */
  crashed: boolean;
  /** Only a processor build is left, on a device whose GPU can run another model. */
  slower: boolean;
}

/** One choice per model, in plan order; a model this device cannot run is left out. */
export function listModelChoices(plan: readonly PlannedStep[], failed: ReadonlySet<string> = new Set()): ModelChoice[] {
  const gpu = plan.some(planned => planned.passedOver === null && planned.step.device === "webgpu");
  return [...new Set(plan.map(planned => planned.step.repo))].flatMap(repo => {
    const builds = plan.filter(planned => planned.step.repo === repo);
    const usable = builds.filter(planned => planned.passedOver === null).map(planned => planned.step);
    const died = builds.find(planned => planned.passedOver?.outcome === "tab_died")?.step;
    const step = usable.find(build => !failed.has(build.id)) ?? usable[0] ?? died;
    if (!step) return [];
    return [{
      repo, name: step.name, step, usable: usable.length > 0, crashed: died !== undefined,
      slower: gpu && step.device === "wasm",
    }];
  });
}
