/** Which style vector does a Kokoro voice pack give a chunk? */
import { expect, test } from "bun:test";
import { pickStyle } from "../src/run-single-graph-engine";

test("a chunk takes the row numbered by its phoneme count, and a longer chunk takes the last row", () => {
  // Three rows, each filled with its own row number.
  const pack = Float32Array.from({ length: 3 * 256 }, (_, index) => Math.floor(index / 256));
  expect(pickStyle(pack, 1)).toEqual(new Float32Array(256).fill(1));
  expect(pickStyle(pack, 9)).toEqual(new Float32Array(256).fill(2));
});
