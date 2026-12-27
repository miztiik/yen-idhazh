/** Which float tensors does one safetensors file hold? */
import { z } from "zod";

const HeaderSchema = z.record(z.string(), z.union([
  z.object({ dtype: z.literal("F32"), shape: z.array(z.int().nonnegative()), data_offsets: z.tuple([z.int(), z.int()]) }),
  z.record(z.string(), z.string()),
]));

export type FloatTensor = { shape: number[]; data: Float32Array };

export function readSafetensors(bytes: Uint8Array): Map<string, FloatTensor> {
  const headerLength = Number(new DataView(bytes.buffer, bytes.byteOffset, 8).getBigUint64(0, true));
  const header = HeaderSchema.parse(JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLength))));
  const tensors = new Map<string, FloatTensor>();
  for (const [name, entry] of Object.entries(header)) {
    if (name === "__metadata__" || !("data_offsets" in entry)) continue;
    const { shape, data_offsets: [start, end] } = entry as { shape: number[]; data_offsets: [number, number] };
    // Copy so the floats sit on a four-byte boundary.
    const data = bytes.slice(8 + headerLength + start, 8 + headerLength + end);
    tensors.set(name, { shape, data: new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4) });
  }
  return tensors;
}
