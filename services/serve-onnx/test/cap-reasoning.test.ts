import { Tensor } from "@huggingface/transformers";
import { expect, test } from "bun:test";
import { ReasoningCap } from "../src/cap-reasoning";

const PROMPT = [1n, 2n];
const OPEN = 7;
const CLOSE = [8, 9];

function allowed(written: bigint[], openedByPrompt = true): number[] {
  const cap = new ReasoningCap({ promptTokens: PROMPT.length, budget: 2, open: [OPEN], close: CLOSE, openedByPrompt });
  const logits = cap._call([[...PROMPT, ...written]], new Tensor("float32", new Float32Array(10).fill(1), [1, 10]));
  return Array.from(logits.data as Float32Array).flatMap((value, token) => value === -Infinity ? [] : [token]);
}

test("reasoning past its budget is closed marker token by marker token, and only then", () => {
  const free = [...Array(10).keys()];
  expect(allowed([3n])).toEqual(free);
  expect(allowed([3n, 4n])).toEqual([8]);
  expect(allowed([3n, 4n, 8n])).toEqual([9]);
  expect(allowed([3n, 4n, 8n, 9n, 5n])).toEqual(free);
  expect(allowed([3n, 4n], false)).toEqual(free);
  expect(allowed([BigInt(OPEN), 3n], false)).toEqual([8]);
});
