/** Which case-set runs does the configured ladder need? */
import { parseArgs } from "node:util";
import type { LadderStep } from "@idhazh/curious-chat/chat-config";
import type { DeviceClass } from "./declare-eval-records";
import { readChatSettings } from "./read-chat-settings";

export interface EvalProfile {
  step: string;
  device: DeviceClass;
}

/** A CPU step answers as a CPU, a GPU step as a desktop, and the first GPU step phones are offered also as a phone. */
export function listEvalProfiles(ladder: readonly LadderStep[]): EvalProfile[] {  const onPhones = ladder.find(step => step.device === "webgpu" && step.on_phones);
  return ladder.flatMap((step): EvalProfile[] => {
    if (step.device === "wasm") return [{ step: step.id, device: "cpu" }];
    const desktop: EvalProfile = { step: step.id, device: "desktop" };
    return step === onPhones ? [desktop, { step: step.id, device: "phone" }] : [desktop];
  });
}

if (import.meta.main) {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { steps: { type: "string", default: "" } } });
  const wanted = values.steps.split(",").map(step => step.trim()).filter(Boolean);
  const profiles = listEvalProfiles(readChatSettings(process.cwd()).ladder);
  const unknown = wanted.filter(step => !profiles.some(profile => profile.step === step));
  if (unknown.length > 0) throw new Error(`no ladder step is named ${unknown.join(", ")}`);
  console.log(JSON.stringify({
    include: profiles.filter(profile => wanted.length === 0 || wanted.includes(profile.step)),
  }));
}
