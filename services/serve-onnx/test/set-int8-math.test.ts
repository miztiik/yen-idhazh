import { expect, test } from "bun:test";
import { Writer } from "protobufjs/minimal";
import { setInt8Math } from "../src/set-int8-math";

/** An ONNX protobuf message from (field number, value) pairs. */
function message(...parts: [number, Uint8Array | string | number][]): Buffer {
  const writer = Writer.create();
  for (const [field, value] of parts) {
    if (typeof value === "number") writer.uint32(field * 8).int64(value);
    else if (typeof value === "string") writer.uint32(field * 8 + 2).string(value);
    else writer.uint32(field * 8 + 2).bytes(value);
  }
  return Buffer.from(writer.finish());
}

// Node op_type 4, attribute 5 and domain 7; attribute name 1, int 3, graph 6 and type 20.
const INT8 = message([1, "accuracy_level"], [3, 4], [20, 2]);

function model(...added: Uint8Array[]) {
  const multiply = message([4, "MatMulNBits"], [5, message([1, "bits"], [3, 4], [20, 2])], [7, "com.microsoft"],
    ...added.map((attribute): [number, Uint8Array] => [5, attribute]));
  const control = message([4, "If"], [5, message([1, "then_branch"], [6, message([1, multiply])], [20, 5])]);
  // A model's ir_version 1 and graph 7, with a graph field this code does not know.
  return message([1, 10], [7, message([1, multiply], [1, control], [999, "unknown"])]);
}

test("8-bit math marks every 4-bit multiply and changes no other byte, and turning it off restores the file", () => {
  const set = setInt8Math(model(), true);
  expect(set.equals(model(INT8))).toBe(true);
  expect(setInt8Math(set, true).equals(set)).toBe(true);
  expect(setInt8Math(set, false).equals(model())).toBe(true);
});
