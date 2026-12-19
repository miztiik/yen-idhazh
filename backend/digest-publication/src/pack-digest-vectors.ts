/** How are search vectors packed and carried forward without changing their bytes? */
import { roundToEven } from "./round-to-even";

export const SEARCH_DIMENSIONS = 384;
export const SEARCH_DTYPE = "int8" as const;
export const SEARCH_VECTOR_SCALE = 1 / 127;

/** Model identity projected from the caller's validated search encoder configuration. */
export interface ConfiguredSearchEncoder {
  readonly model_id: string;
}

export interface DigestEmbeddings {
  model_id: string;
  dimensions: number;
  dtype: "int8";
  vectors: Record<string, string>;
}

export function quantiseVector(vector: readonly number[]): Uint8Array {
  if (vector.length !== SEARCH_DIMENSIONS) {
    throw new Error(`expected ${SEARCH_DIMENSIONS} dimensions, got ${vector.length}`);
  }
  return Uint8Array.from(vector, (value) => {
    if (!Number.isFinite(value)) throw new Error("vector components must be finite");
    return roundToEven(Math.max(-1, Math.min(1, value)) * 127) & 0xff;
  });
}

export function packVector(vector: readonly number[]): string {
  return Buffer.from(quantiseVector(vector)).toString("base64");
}

export function packDigestVectors(
  itemIds: readonly string[],
  vectors: readonly (readonly number[])[],
  encoder: ConfiguredSearchEncoder,
): DigestEmbeddings {
  if (itemIds.length !== vectors.length) throw new Error("encoder vector count does not match items");
  if (new Set(itemIds).size !== itemIds.length) throw new Error("duplicate item IDs in encoder results");
  const packed: Record<string, string> = {};
  itemIds.forEach((itemId, index) => { packed[itemId] = packVector(vectors[index]!); });
  return { model_id: encoder.model_id, dimensions: SEARCH_DIMENSIONS, dtype: SEARCH_DTYPE, vectors: packed };
}

/** Decode only complete base64 groups and reject malformed stored vectors. */
export function vectorBytes(encoded: string, dimensions: number): Uint8Array | null {
  const match = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.exec(encoded);
  if (match === null || match[0].length !== encoded.length) {
    return null;
  }
  const bytes = Buffer.from(encoded, "base64");
  return bytes.length === dimensions ? bytes : null;
}

export function mergeEmbeddings(
  previous: DigestEmbeddings | null,
  current: DigestEmbeddings | null,
): DigestEmbeddings | null {
  if (previous === null) return current;
  if (current === null) return previous;
  if (previous.model_id !== current.model_id || previous.dimensions !== current.dimensions || previous.dtype !== current.dtype) {
    return current;
  }
  return { ...current, vectors: { ...previous.vectors, ...current.vectors } };
}
