import { Tensor } from "@huggingface/transformers";
import type { PreTrainedTokenizer } from "@huggingface/transformers";
import { expect, test } from "bun:test";
import { listPartialTokens, Utf8Guard } from "../src/guard-reply-utf8";

function vocabulary(decoder: string, tokens: string[]) {
  return {
    _tokenizerJSON: { decoder: { type: decoder } },
    get_vocab: () => new Map(tokens.map((token, id) => [token, id])),
  } as unknown as PreTrainedTokenizer;
}

test("a character's bytes stay together, so no stray byte can trap a JSON string open", () => {
  // Byte-level: "a", a continuation byte (0x80), a lead byte (0xC3) and a whole two-byte letter.
  const partial = listPartialTokens(vocabulary("ByteLevel", ["a", "\u0122", "\u00c3", "\u00c3\u00a9"]));
  expect([...partial.keys()]).toEqual([1, 2]);
  const guard = new Utf8Guard({ promptTokens: 1, partial });
  const allowed = (written: bigint[]) => {
    const logits = guard._call([[9n, ...written]], new Tensor("float32", new Float32Array(4).fill(1), [1, 4]));
    return Array.from(logits.data as Float32Array).flatMap((value, token) => value === -Infinity ? [] : [token]);
  };
  expect(allowed([0n])).toEqual([0, 2, 3]);
  expect(allowed([2n])).toEqual([1]);
  expect(allowed([2n, 1n])).toEqual([0, 2, 3]);
  // A byte-fallback vocabulary names raw bytes <0xNN>.
  expect([...listPartialTokens(vocabulary("Sequence", ["a", "<0x80>", "<0x41>"])).keys()]).toEqual([1]);
});
