/** Are voice vectors read from a safetensors file as the floats it holds? */
import { expect, test } from "bun:test";
import { readSafetensors } from "../src/read-safetensors";

test("a tensor is read by name past the header and the metadata entry", () => {
  const header = new TextEncoder().encode(JSON.stringify({
    __metadata__: { source: "test" }, bf_emma: { dtype: "F32", shape: [2, 2], data_offsets: [0, 16] },
  }));
  const bytes = new Uint8Array(8 + header.length + 16);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(header.length), true);
  bytes.set(header, 8);
  bytes.set(new Uint8Array(Float32Array.of(1, 2, 3, 4).buffer), 8 + header.length);
  expect([...readSafetensors(bytes).get("bf_emma")!.data]).toEqual([1, 2, 3, 4]);
});
