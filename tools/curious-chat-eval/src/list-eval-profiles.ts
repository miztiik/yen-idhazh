/** Which case-set runs does the configured ladder need? */
import { join } from "node:path";
import { ChatConfigSchema, type LadderStep } from "@idhazh/curious-chat/chat-config";
import type { DeviceClass } from "./declare-eval-records";

export interface EvalProfile {
  step: string;
  device: DeviceClass;
}

/** A CPU step answers as a CPU, a GPU step as a desktop, and the first GPU step phones are offered also as a phone. */
export function listEvalProfiles(ladder: readonly LadderStep[]): EvalProfile[] {
  const onPhones = ladder.find(step => step.device === "webgpu" && step.on_phones);
  return ladder.flatMap((step): EvalProfile[] => {
    if (step.device === "wasm") return [{ step: step.id, device: "cpu" }];
    const desktop: EvalProfile = { step: step.id, device: "desktop" };
    return step === onPhones ? [desktop, { step: step.id, device: "phone" }] : [desktop];
  });
}

if (import.meta.main) {
  const config = await Bun.file(join(process.cwd(), "config", "curious-chat", "settings.json")).json();
  console.log(JSON.stringify({ include: listEvalProfiles(ChatConfigSchema.parse(config).browser.ladder) }));
}
