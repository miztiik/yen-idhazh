/** Does one function give every chat request the same thinking switch, in the same place? */
import { describe, expect, test } from "bun:test";
import { buildReasoningRequestFields } from "../src/build-reasoning-request-fields";

describe("reasoning request fields", () => {
  test("set the model's switch off or on beside its own template variables without touching them", () => {
    const own = { response_style: "concise", nested: { level: 2 } };
    expect(buildReasoningRequestFields({ chatTemplateKwargs: own, thinkingKwarg: "enable_thinking", thinking: false }))
      .toEqual({ chat_template_kwargs: { response_style: "concise", nested: { level: 2 }, enable_thinking: false } });
    expect(buildReasoningRequestFields({ chatTemplateKwargs: own, thinkingKwarg: "enable_thinking", thinking: true }))
      .toEqual({ chat_template_kwargs: { response_style: "concise", nested: { level: 2 }, enable_thinking: true } });
    expect(own).toEqual({ response_style: "concise", nested: { level: 2 } });
  });

  test("put the budget fields ahead of the template variables, even for a budget of zero", () => {
    const withBudget = (budgetTokens: number) => JSON.stringify(buildReasoningRequestFields({
      chatTemplateKwargs: {}, thinkingKwarg: "enable_thinking", thinking: true, budgetTokens,
    }));
    expect(withBudget(512)).toBe(
      '{"reasoning_budget_tokens":512,"reasoning_budget_message":"","chat_template_kwargs":{"enable_thinking":true}}',
    );
    expect(withBudget(0)).toStartWith('{"reasoning_budget_tokens":0,');
  });

  test("add no switch for a model that names none and leave out a map with nothing in it", () => {
    expect(buildReasoningRequestFields({
      chatTemplateKwargs: { response_style: "concise" }, thinkingKwarg: null, thinking: true,
    })).toEqual({ chat_template_kwargs: { response_style: "concise" } });
    expect(Object.keys(buildReasoningRequestFields({ chatTemplateKwargs: {}, thinkingKwarg: null, thinking: true })))
      .toEqual([]);
    expect(Object.keys(buildReasoningRequestFields({
      chatTemplateKwargs: {}, thinkingKwarg: null, thinking: false, budgetTokens: 64,
    }))).toEqual(["reasoning_budget_tokens", "reasoning_budget_message"]);
  });

  test("let the switch win over a value already in the map, keeping its place", () => {
    const stored = { enable_thinking: true, response_style: "concise" };
    const { chat_template_kwargs } = buildReasoningRequestFields({
      chatTemplateKwargs: stored, thinkingKwarg: "enable_thinking", thinking: false,
    });
    expect(JSON.stringify(chat_template_kwargs)).toBe('{"enable_thinking":false,"response_style":"concise"}');
  });
});
