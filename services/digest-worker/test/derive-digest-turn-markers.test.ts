import { expect, test } from "bun:test";
import {
  deriveDigestTurnMarkers,
  digestTurnMarkersFromRenderings,
  digestTurnMarkersSha256,
} from "../src/derive-digest-turn-markers";

const system = "You are a probe.";
const user = "Answer with the one word this shape allows.";
const reply = "The earlier reply.";
const follow = "Answer once more.";
const turn = (role: string, text: string) => `<|im_start|>${role}\n${text}<|im_end|>\n`;
const opening = "<|im_start|>assistant\n";
const renderings = {
  plain: turn("system", system) + turn("user", user) + opening,
  thinking: turn("system", system) + turn("user", user) + opening,
  history: turn("user", user) + turn("assistant", reply) + turn("user", follow) + opening,
  thinkingClose: null,
};

test("derives the supported template envelope and its stable digest", () => {
  const markers = digestTurnMarkersFromRenderings(renderings);
  expect(markers).toEqual({
    systemOpening: "<|im_start|>system\n",
    userOpening: "<|im_start|>user\n",
    closing: "<|im_end|>\n",
    replyOpening: opening,
    thinkingOpening: opening,
    systemPlacement: "own_turn",
    systemJoiner: "",
    thinkingClose: null,
  });
  expect(digestTurnMarkersSha256(markers)).toBe(
    "90ed7082379b27a029e8bec7edf1076ff85307c0419738af0b49879408c55ef1",
  );
});

test("asks the live template with the thinking switch off, on, then off again", async () => {
  const answers = [renderings.plain, renderings.thinking, renderings.history];
  const switches: unknown[] = [];
  await deriveDigestTurnMarkers({
    runtime: {
      modelId: "probe", modelSha256: "a".repeat(64), baseUrl: "http://127.0.0.1:8080", timeoutMs: 1_000,
      sampling: {}, cachePrompt: true, chatTemplateKwargs: {}, thinkingEnabled: false, reasoningDelimiters: null,
    },
    thinkingClose: null,
    transport: async (_url, payload) => {
      switches.push(payload.chat_template_kwargs);
      return { prompt: answers[switches.length - 1] };
    },
    signal: new AbortController().signal,
  });
  expect(switches).toEqual([{ enable_thinking: false }, { enable_thinking: true }, { enable_thinking: false }]);
});

test("refuses a template that repeats its preamble or uses uncleanable role markers", () => {
  expect(() => digestTurnMarkersFromRenderings({
    ...renderings,
    history: `preamble${renderings.history}`,
  })).toThrow();
  const unsafe = (role: string, text: string) => `${role}: ${text}\n`;
  expect(() => digestTurnMarkersFromRenderings({
    ...renderings,
    plain: unsafe("system", system) + unsafe("user", user) + "assistant: ",
    thinking: unsafe("system", system) + unsafe("user", user) + "assistant: ",
    history: unsafe("user", user) + unsafe("assistant", reply) + unsafe("user", follow) + "assistant: ",
  })).toThrow("not removed by the source cleaner");
});
