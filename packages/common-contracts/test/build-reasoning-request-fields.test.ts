/** Does one function give every chat request the same thinking switch, in the same place? */
import { describe, expect, test } from "bun:test";
import { THINKING_SWITCH_KEY, buildReasoningRequestFields } from "../src/build-reasoning-request-fields";

describe("reasoning request fields", () => {
  test("set llama-server's own switch off or on beside the model's template variables without touching them", () => {
    expect(THINKING_SWITCH_KEY).toBe("enable_thinking");
    const own = { response_style: "concise", nested: { level: 2 } };
    expect(buildReasoningRequestFields({ chatTemplateKwargs: own, thinking: false }))
      .toEqual({ chat_template_kwargs: { response_style: "concise", nested: { level: 2 }, enable_thinking: false } });
    expect(buildReasoningRequestFields({ chatTemplateKwargs: own, thinking: true }))
      .toEqual({ chat_template_kwargs: { response_style: "concise", nested: { level: 2 }, enable_thinking: true } });
    expect(own).toEqual({ response_style: "concise", nested: { level: 2 } });
  });

  test("put the budget fields ahead of the template variables, even for a budget of zero", () => {
    const withBudget = (budgetTokens: number) => JSON.stringify(buildReasoningRequestFields({
      chatTemplateKwargs: {}, thinking: true, budgetTokens,
    }));
    expect(withBudget(512)).toBe(
      '{"reasoning_budget_tokens":512,"reasoning_budget_message":"","chat_template_kwargs":{"enable_thinking":true}}',
    );
    expect(withBudget(0)).toStartWith('{"reasoning_budget_tokens":0,');
  });

  test("add no budget fields for an undefined budget, so an optional budget passes straight through", () => {
    const budget = (budgetTokens: number | undefined) => JSON.stringify(buildReasoningRequestFields({
      chatTemplateKwargs: { response_style: "concise" }, thinking: true, budgetTokens,
    }));
    expect(budget(undefined)).toBe('{"chat_template_kwargs":{"response_style":"concise","enable_thinking":true}}');
    expect(budget(64)).toBe(
      '{"reasoning_budget_tokens":64,"reasoning_budget_message":"","chat_template_kwargs":{"response_style":"concise","enable_thinking":true}}',
    );
  });

  test("let the switch win over a value already in the map, keeping its place", () => {
    const stored = { enable_thinking: true, response_style: "concise" };
    const { chat_template_kwargs } = buildReasoningRequestFields({ chatTemplateKwargs: stored, thinking: false });
    expect(JSON.stringify(chat_template_kwargs)).toBe('{"enable_thinking":false,"response_style":"concise"}');
  });
});
