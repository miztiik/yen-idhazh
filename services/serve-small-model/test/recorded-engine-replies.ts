// Replies recorded from litert-lm 0.21.0 serving Gemma 4 E2B on an ubuntu-latest runner.
const chunk = (choices: unknown[], usage: unknown = null) => `data: ${JSON.stringify({
  id: "chatcmpl_20261224214441221704", object: "chat.completion.chunk", created: 1798148681,
  model: "gemma-4-e2b-it", choices, usage,
})}`;
const delta = (content: string) => chunk([{ index: 0, delta: { content }, finish_reason: null }]);

// "Count to fifty." with max_tokens 16: the engine reports "stop" although the reply was cut.
export const CUT_REPLY: readonly (readonly [number, string])[] = [
  [1_120, chunk([{ index: 0, delta: { role: "assistant" }, finish_reason: null }])],
  ...["1", ",", " ", "2", ",", " ", "3", ",", " ", "4", ",", " ", "5", ",", " ", "6"]
    .map((token, index) => [1_810 + index * 54, delta(token)] as const),
  [2_620, chunk([{ index: 0, delta: {}, finish_reason: "stop" }])],
  [2_620, chunk([], {
    prompt_tokens: 13, completion_tokens: 16, total_tokens: 29,
    prompt_tokens_details: { cached_tokens: 0 }, completion_tokens_details: { reasoning_tokens: 0 },
  })],
  [2_620, "data: [DONE]"],
];

export const OVER_CONTEXT_REFUSAL = JSON.stringify({ error: {
  message: "litert_lm._ffi.LiteRtLmError: RESOURCE_EXHAUSTED: Input token ids are too long. Exceeding the "
    + "maximum number of tokens allowed: 9009 >= 8192 [type.googleapis.com/odml.litert_lm.ContextLimitReached='']",
  type: "invalid_request_error", param: null, code: null,
} });

// A streamed request fails after the engine has answered 200, in an error event of its own.
export const STREAM_FAILURE = (detail: string) => [0, `event: response.error\ndata: ${JSON.stringify({ error: detail })}`] as const;

export function replay(events: readonly (readonly [number, string])[]) {
  const encoder = new TextEncoder();
  let next = 0;
  let clock = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const event = events[next++];
      if (event === undefined) return controller.close();
      clock = event[0];
      controller.enqueue(encoder.encode(`${event[1]}\n\n`));
    },
  }, { highWaterMark: 0 });
  return { body, now: () => clock };
}
