/** Which tokens would break the reply's UTF-8? The grammar accepts a stray continuation byte and then cannot close. */
import { LogitsProcessor } from "@huggingface/transformers";
import type { PreTrainedTokenizer, Tensor } from "@huggingface/transformers";

const EMPTY = new Uint8Array();

function decodes(bytes: Uint8Array, whole: boolean): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: !whole });
    return true;
  } catch {
    return false;
  }
}

// A byte-level vocabulary writes each byte as one character: a printable byte as itself, the rest from U+0100 up.
function byteLevelAlphabet(): Map<string, number> {
  const printable = (byte: number) => (byte >= 33 && byte <= 126) || (byte >= 161 && byte !== 173);
  let next = 256;
  return new Map(Array.from({ length: 256 }, (_, byte) =>
    [String.fromCharCode(printable(byte) ? byte : next++), byte] as const));
}

/** The bytes of every token that is not whole characters on its own; every other token writes whole characters. */
export function listPartialTokens(tokenizer: PreTrainedTokenizer): Map<number, Uint8Array> {
  const alphabet = tokenizer._tokenizerJSON.decoder?.type === "ByteLevel" ? byteLevelAlphabet() : null;
  const partial = new Map<number, Uint8Array>();
  for (const [token, id] of tokenizer.get_vocab()) {
    const fallback = /^<0x([\da-f]{2})>$/i.exec(token)?.[1];
    const codes = alphabet ? Array.from(token, character => alphabet.get(character))
      : fallback === undefined ? [] : [Number.parseInt(fallback, 16)];
    if (codes.includes(undefined)) continue;
    const bytes = Uint8Array.from(codes as number[]);
    if (!decodes(bytes, true)) partial.set(id, bytes);
  }
  return partial;
}

function unfinished(bytes: Uint8Array): Uint8Array {
  const start = bytes.findLastIndex(byte => (byte & 0xc0) !== 0x80);
  const lead = bytes[start] ?? 0;
  const length = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  return bytes.length - start < length ? bytes.slice(start) : EMPTY;
}

/** Keeps a character's bytes together: none may start mid-character, and an open one must be finished. */
export class Utf8Guard extends LogitsProcessor {
  private readonly stray: number[];

  constructor(private readonly input: { promptTokens: number; partial: ReadonlyMap<number, Uint8Array> }) {
    super();
    this.stray = [...input.partial].filter(([, bytes]) => !decodes(bytes, false)).map(([id]) => id);
  }

  _call(inputIds: bigint[][], logits: Tensor): Tensor {
    const { promptTokens, partial } = this.input;
    let open: Uint8Array = EMPTY;
    for (const token of inputIds[0]!.slice(promptTokens)) {
      const bytes = partial.get(Number(token));
      open = bytes ? unfinished(Uint8Array.of(...open, ...bytes)) : EMPTY;
    }
    const data = logits.data as Float32Array;
    if (open.length === 0) {
      for (const id of this.stray) data[id] = -Infinity;
      return logits;
    }
    const fitting = [...partial].filter(([, bytes]) => decodes(Uint8Array.of(...open, ...bytes), false))
      .map(([id]) => [id, data[id]!] as const);
    data.fill(-Infinity);
    for (const [id, score] of fitting) data[id] = score;
    return logits;
  }
}
