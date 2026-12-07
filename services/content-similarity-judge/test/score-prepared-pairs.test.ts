/** Preserve the selected-token proof and reject a reply that loses it in transit. */
import { expect, test } from "bun:test";
import { boundedEnvelope, readNativeVerdict } from "../src/read-native-verdict";

test("a native literal is not a grade without the selected verdict-position evidence", async () => {
  const recording = await Bun.file(new URL(
    "../../../tools/council-caller/test/similarity-native.json.gz", import.meta.url,
  )).arrayBuffer();
  const captured = JSON.parse(Buffer.from(Bun.gunzipSync(new Uint8Array(recording))).toString("utf8")) as {
    exchanges: Array<{ path: string; response: string }>;
  };
  const tuning = await Bun.file(new URL("../../../config/judges/content-similarity-judge.json", import.meta.url)).json();
  const model = await Bun.file(new URL(`../../../config/${tuning.models_file}`, import.meta.url)).json();
  const { thinking_close, reasoning_delimiters } = model.summarizer;
  const close = reasoning_delimiters[1];
  const envelope = boundedEnvelope(tuning.bounded_thinking.max_reasoning_tokens,
    tuning.bounded_thinking.end_token_ids, thinking_close.slice(thinking_close.indexOf(close)));
  const replies = captured.exchanges.filter(exchange => exchange.path === "/completions")
    .map(exchange => JSON.parse(exchange.response) as Record<string, unknown>);
  const real = replies.find(reply => readNativeVerdict(reply, envelope).verdict !== null);
  expect(real).toBeDefined();
  const { completion_probabilities: _lostEvidence, ...damaged } = real!;
  expect(readNativeVerdict(damaged, envelope)).toEqual({ verdict: null, margin: null, window: null });
});
