/** How does an ONNX graph read with its 4-bit matrix multiplies set to 8-bit or 32-bit float math? */
import { Reader, Writer } from "protobufjs/minimal";

// ONNX Runtime rounds a MatMulNBits node's activations to 8 bits only when its accuracy_level is 4, and
// computes in 32-bit float without one. Only that attribute is written; every other byte is kept, fields
// this code does not know included, which decoding and re-encoding the whole graph would drop.
// The field numbers below are the ONNX protobuf schema's, so they cannot vary.
const MODEL_GRAPH = 7;
const GRAPH_NODE = 1;
const NODE_OP_TYPE = 4;
const NODE_ATTRIBUTE = 5;
const ATTRIBUTE_NAME = 1;
const ATTRIBUTE_INT = 3;
const ATTRIBUTE_GRAPH = 6;
const ATTRIBUTE_GRAPHS = 11;
const ATTRIBUTE_TYPE = 20;
const ATTRIBUTE_TYPE_INT = 2;
const INT8_ACCURACY_LEVEL = 4;
const VARINT = 0;
const BYTES = 2;

const tag = (field: number, wire: number) => field * 8 + wire;
const delimited = (field: number, value: Uint8Array) =>
  Writer.create().uint32(tag(field, BYTES)).bytes(value).finish();

function* fields(message: Uint8Array) {
  const reader = Reader.create(message);
  while (reader.pos < reader.len) {
    const start = reader.pos;
    const key = reader.uint32();
    let value: Uint8Array | null = null;
    if ((key & 7) === BYTES) value = reader.bytes();
    else reader.skipType(key & 7);
    yield { field: key >>> 3, value, encoded: message.subarray(start, reader.pos) };
  }
}

/** The message with each sub-message in `field` passed through `edit`. */
function edited(message: Uint8Array, field: number, edit: (value: Uint8Array) => Uint8Array): Buffer {
  return Buffer.concat(Array.from(fields(message), part =>
    part.field === field && part.value ? delimited(field, edit(part.value)) : part.encoded));
}

function text(message: Uint8Array, field: number): string {
  for (const part of fields(message)) if (part.field === field && part.value) return Buffer.from(part.value).toString();
  return "";
}

const INT8_ATTRIBUTE = Writer.create()
  .uint32(tag(ATTRIBUTE_NAME, BYTES)).string("accuracy_level")
  .uint32(tag(ATTRIBUTE_INT, VARINT)).int64(INT8_ACCURACY_LEVEL)
  .uint32(tag(ATTRIBUTE_TYPE, VARINT)).int32(ATTRIBUTE_TYPE_INT)
  .finish();

export function setInt8Math(model: Uint8Array, int8: boolean): Buffer {
  const graph = (value: Uint8Array): Uint8Array => edited(value, GRAPH_NODE, node);
  const node = (value: Uint8Array): Uint8Array => {
    if (text(value, NODE_OP_TYPE) !== "MatMulNBits") {
      // A control-flow node holds graphs of its own.
      return edited(value, NODE_ATTRIBUTE, attribute =>
        edited(edited(attribute, ATTRIBUTE_GRAPH, graph), ATTRIBUTE_GRAPHS, graph));
    }
    const kept = Array.from(fields(value)).filter(part => !(part.field === NODE_ATTRIBUTE && part.value
      && text(part.value, ATTRIBUTE_NAME) === "accuracy_level")).map(part => part.encoded);
    return Buffer.concat(int8 ? [...kept, delimited(NODE_ATTRIBUTE, INT8_ATTRIBUTE)] : kept);
  };
  return edited(model, MODEL_GRAPH, graph);
}
