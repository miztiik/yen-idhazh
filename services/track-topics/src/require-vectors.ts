/** Which vector does each of these texts get, when every one of them needs one? */
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { StoryEncoder } from "./encode-story-texts";

export async function requireVectors(encoder: StoryEncoder, texts: string[], operation: OperationMetadata, signal: AbortSignal) {
  const vectors = await encoder.encode(texts, operation, signal);
  if (vectors.some(vector => vector === null)) throw new Error("The encoder skipped a required text");
  return vectors as number[][];
}
