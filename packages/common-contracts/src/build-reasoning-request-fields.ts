/** Builds the chat-body fields that switch llama-server's thinking for one request. */

type ReasoningSwitch = {
  chatTemplateKwargs: Readonly<Record<string, unknown>>;
  thinkingKwarg: string | null;
  thinking: boolean;
};

type TemplateFields = { chat_template_kwargs?: Record<string, unknown> };
type BudgetFields = { reasoning_budget_tokens: number; reasoning_budget_message: string };

/**
 * Spread the result into a chat or apply-template body. `chat_template_kwargs` is the model's own
 * template variables with its switch set to `thinking`; it is left out when that map is empty, and a
 * null `thinkingKwarg` adds no switch. Giving `budgetTokens` also adds `reasoning_budget_tokens` and an
 * empty `reasoning_budget_message`, placed before `chat_template_kwargs` so the body keeps its key order.
 */
export function buildReasoningRequestFields(
  input: ReasoningSwitch & { budgetTokens: number },
): BudgetFields & TemplateFields;
export function buildReasoningRequestFields(input: ReasoningSwitch): TemplateFields;
export function buildReasoningRequestFields(
  input: ReasoningSwitch & { budgetTokens?: number },
): TemplateFields & Partial<BudgetFields> {
  const chatTemplateKwargs: Record<string, unknown> = {
    ...input.chatTemplateKwargs,
    ...(input.thinkingKwarg === null ? {} : { [input.thinkingKwarg]: input.thinking }),
  };
  return {
    ...(input.budgetTokens === undefined
      ? {}
      : { reasoning_budget_tokens: input.budgetTokens, reasoning_budget_message: "" }),
    ...(Object.keys(chatTemplateKwargs).length === 0 ? {} : { chat_template_kwargs: chatTemplateKwargs }),
  };
}
