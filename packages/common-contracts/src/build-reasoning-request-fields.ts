/** Builds the chat-body fields that switch llama-server's thinking for one request. */

/**
 * llama-server's own key for switching reasoning, so it cannot vary per model: the server parses
 * `chat_template_kwargs.enable_thinking` as a boolean, its `--reasoning on|off` flag sets the same key, and it
 * passes `enable_thinking` to every chat template it renders. A template that names its switch otherwise sets
 * that variable in the model file's `chat_template_kwargs`.
 */
export const THINKING_SWITCH_KEY = "enable_thinking";

type ReasoningSwitch = {
  chatTemplateKwargs: Readonly<Record<string, unknown>>;
  thinking: boolean;
};

type TemplateFields = { chat_template_kwargs: Record<string, unknown> };
type BudgetFields = { reasoning_budget_tokens: number; reasoning_budget_message: string };

/**
 * Spread the result into a chat or apply-template body. `chat_template_kwargs` is the model's own
 * template variables with `THINKING_SWITCH_KEY` set to `thinking`; the switch wins over a same-named value
 * and keeps that value's place. Giving `budgetTokens` also adds `reasoning_budget_tokens` and an
 * empty `reasoning_budget_message`, placed before `chat_template_kwargs` so the body keeps its key order.
 * An undefined `budgetTokens` adds neither, so a reasoning setting that may or may not cap thinking can pass its
 * budget in as it is.
 */
export function buildReasoningRequestFields(
  input: ReasoningSwitch & { budgetTokens: number },
): BudgetFields & TemplateFields;
export function buildReasoningRequestFields(input: ReasoningSwitch): TemplateFields;
export function buildReasoningRequestFields(
  input: ReasoningSwitch & { budgetTokens: number | undefined },
): TemplateFields & Partial<BudgetFields>;
export function buildReasoningRequestFields(
  input: ReasoningSwitch & { budgetTokens?: number | undefined },
): TemplateFields & Partial<BudgetFields> {
  return {
    ...(input.budgetTokens === undefined
      ? {}
      : { reasoning_budget_tokens: input.budgetTokens, reasoning_budget_message: "" }),
    chat_template_kwargs: { ...input.chatTemplateKwargs, [THINKING_SWITCH_KEY]: input.thinking },
  };
}
