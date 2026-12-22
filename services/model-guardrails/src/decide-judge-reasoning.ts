/** Does the guardrails judge's `reasoning` setting ask for thinking its model preset can give, and capped at what? */
import type { ReasoningSetting } from "@idhazh/common-contracts/reasoning-setting";

export type JudgeReasoning = { thinking: boolean; budgetTokens: number | undefined };

/**
 * Both judge paths decide here, so the refusal exists once. `on` against a preset that declares no `thinking_close`
 * is refused instead of run with thinking off: a setting that says one thing while the requests do another is the
 * defect, and nothing downstream would show it.
 */
export function decideJudgeReasoning(input: {
  reasoning: ReasoningSetting;
  presetThinks: boolean;
  modelsFile: string;
}): JudgeReasoning {
  const { reasoning } = input;
  if (reasoning.mode === "off") return { thinking: false, budgetTokens: undefined };
  if (!input.presetThinks) {
    throw new Error(
      `The model-guardrails judge sets reasoning.mode "on", but ${input.modelsFile} declares no thinking_close, `
      + 'so its model cannot think. Set reasoning.mode "off" or name a preset that declares thinking_close.',
    );
  }
  return { thinking: true, budgetTokens: reasoning.budget_tokens };
}
