import { expect, test } from "bun:test";
import { readEngineSpeed } from "../src/measure-engine-speed";

// Printed by `litert-lm benchmark` 0.21.0 for Gemma 4 E2B on an ubuntu-latest runner.
const RECORDED = `Benchmarking model: gemma-4-e2b-it
Backend                    : cpu
Number of tokens in prefill: 1024
Number of tokens in decode : 256
----- Results -----
Prefill speed:        207.97 tokens/s
Decode speed:         17.11 tokens/s
Init time:            0.2801 s
Time to first token:  4.9823 s
Init to first token:  5.6025 s
`;

test("the runtime's benchmark report is read into speeds", () => {
  expect(readEngineSpeed(RECORDED)).toEqual({
    prefill_tokens_per_second: 207.97, decode_tokens_per_second: 17.11, init_seconds: 0.2801, first_token_seconds: 4.9823,
  });
  expect(() => readEngineSpeed("----- Results -----\n")).toThrow();
});
