/** When has a reply reasoned long enough, and how is its reasoning then closed? */
import { LogitsProcessor } from "@huggingface/transformers";
import type { Tensor } from "@huggingface/transformers";

function includesRun(tokens: readonly number[], run: readonly number[]): boolean {
  return tokens.some((_, start) => run.every((token, offset) => tokens[start + offset] === token));
}

/** After `budget` tokens of open reasoning, writes the closing marker token by token. */
export class ReasoningCap extends LogitsProcessor {
  constructor(private readonly input: {
    promptTokens: number; budget: number; open: number[]; close: number[]; openedByPrompt: boolean;
  }) {
    super();
  }

  _call(inputIds: bigint[][], logits: Tensor): Tensor {
    const { promptTokens, budget, open, close, openedByPrompt } = this.input;
    const written = inputIds[0]!.slice(promptTokens).map(Number);
    if (written.length < budget || !(openedByPrompt || includesRun(written, open)) || includesRun(written, close)) {
      return logits;
    }
    let matched = close.length - 1;
    while (matched > 0 && !close.slice(0, matched).every((token, at) => written[written.length - matched + at] === token)) {
      matched -= 1;
    }
    const data = logits.data as Float32Array;
    data.fill(-Infinity);
    data[close[matched]!] = 0;
    return logits;
  }
}
