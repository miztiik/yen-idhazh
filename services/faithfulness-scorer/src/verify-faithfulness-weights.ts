/** Does an ONNX model graph contain only self-contained standard ops and the exact official FP32 weights? */
import { createHash } from "node:crypto";
import { InferenceSession } from "onnxruntime-node";

const MAX_SAFETENSORS_HEADER_BYTES = 100_000_000;
const ONNX_DATA_TYPE_FLOAT = 1n;
const ONNX_DATA_LOCATION_DEFAULT = 0n;
const FORBIDDEN_ATTR_TYPES = new Set([5n, 10n, 11n, 12n]);
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

function sha256Hex(chunks: readonly Uint8Array[]): string {
  const hash = createHash("sha256");
  for (const chunk of chunks) hash.update(chunk);
  return hash.digest("hex");
}

function fingerprint(dims: readonly number[], chunks: readonly Uint8Array[]): string {
  return `${dims.join(",")}#${sha256Hex(chunks)}`;
}

function addFingerprint(map: Map<string, Set<string>>, key: string, name: string): void {
  let names = map.get(key);
  if (names === undefined) {
    names = new Set<string>();
    map.set(key, names);
  }
  names.add(name);
}

function safeElementCount(dims: readonly number[]): number {
  let count = 1;
  for (const dim of dims) {
    if (!Number.isSafeInteger(dim) || dim < 0) {
      throw new Error("Invalid tensor dimension");
    }
    const next = count * dim;
    if (!Number.isSafeInteger(next)) {
      throw new Error("Tensor element count exceeds safe bounds");
    }
    count = next;
  }
  const bytes = count * 4;
  if (!Number.isSafeInteger(bytes)) {
    throw new Error("Tensor byte count exceeds safe bounds");
  }
  return count;
}

function transposeFp32Words(raw: Uint8Array, rows: number, cols: number): Uint8Array {
  const transposed = new Uint8Array(raw.byteLength);
  if (raw.byteLength === 0) return transposed;
  const source = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const target = new DataView(transposed.buffer, transposed.byteOffset, transposed.byteLength);
  for (let row = 0; row < rows; row += 1) {
    const rowBase = row * cols;
    for (let col = 0; col < cols; col += 1) {
      target.setUint32((col * rows + row) * 4, source.getUint32((rowBase + col) * 4, true), true);
    }
  }
  return transposed;
}

export function readSafetensorsWeights(bytes: Uint8Array): {
  byWeight: Map<string, Set<string>>;
  names: Set<string>;
} {
  if (bytes.byteLength < 8) {
    throw new Error("Invalid safetensors header length");
  }
  const headerView = new DataView(bytes.buffer, bytes.byteOffset, 8);
  const rawHeaderSize = headerView.getBigUint64(0, true);
  if (rawHeaderSize <= 0n || rawHeaderSize > BigInt(MAX_SAFETENSORS_HEADER_BYTES)) {
    throw new Error("Safetensors header size is out of bounds");
  }
  const headerSize = Number(rawHeaderSize);
  const dataStart = 8 + headerSize;
  if (dataStart > bytes.byteLength) {
    throw new Error("Safetensors header exceeds file length");
  }
  const parsed: unknown = JSON.parse(utf8Decoder.decode(bytes.subarray(8, dataStart)));
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Safetensors header must be a JSON object");
  }
  const dataBytes = bytes.byteLength - dataStart;
  const byWeight = new Map<string, Set<string>>();
  const names = new Set<string>();

  for (const [name, entry] of Object.entries(parsed as Record<string, unknown>)) {
    if (name === "__metadata__") {
      if (
        entry === null || typeof entry !== "object" || Array.isArray(entry)
        || Object.values(entry).some(value => typeof value !== "string")
      ) {
        throw new Error("Invalid safetensors metadata header");
      }
      continue;
    }
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("Invalid safetensors tensor descriptor");
    }
    const descriptor = entry as Record<string, unknown>;
    if (descriptor.dtype !== "F32") {
      throw new Error("Faithfulness weights must use the publisher's FP32 precision");
    }
    if (
      !Array.isArray(descriptor.shape)
      || descriptor.shape.some(dim => typeof dim !== "number" || !Number.isSafeInteger(dim) || dim < 0)
    ) {
      throw new Error("Invalid safetensors tensor shape");
    }
    const shape = descriptor.shape as number[];
    if (
      !Array.isArray(descriptor.data_offsets)
      || descriptor.data_offsets.length !== 2
      || typeof descriptor.data_offsets[0] !== "number"
      || typeof descriptor.data_offsets[1] !== "number"
    ) {
      throw new Error("Invalid safetensors data_offsets");
    }
    const [begin, end] = [descriptor.data_offsets[0], descriptor.data_offsets[1]];
    if (
      !Number.isSafeInteger(begin) || !Number.isSafeInteger(end)
      || begin < 0 || begin > end || end > dataBytes
    ) {
      throw new Error("Safetensors tensor offsets are out of bounds");
    }
    const expectedBytes = safeElementCount(shape) * 4;
    if (end - begin !== expectedBytes) {
      throw new Error("Safetensors tensor byte range does not match its FP32 shape");
    }
    const raw = bytes.subarray(dataStart + begin, dataStart + end);
    addFingerprint(byWeight, fingerprint(shape, [raw]), name);
    if (shape.length === 2) {
      const [rows, cols] = [shape[0]!, shape[1]!];
      addFingerprint(byWeight, fingerprint([cols, rows], [transposeFp32Words(raw, rows, cols)]), name);
    }
    names.add(name);
  }
  if (names.size === 0) {
    throw new Error("Safetensors checkpoint contains no weights");
  }
  return { byWeight, names };
}

function readVarint(bytes: Uint8Array, start: number, end: number): { value: bigint; next: number } {
  let result = 0n;
  let shift = 0n;
  let cursor = start;
  while (cursor < end && shift < 64n) {
    const byte = bytes[cursor]!;
    cursor += 1;
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, next: cursor };
    }
    shift += 7n;
  }
  throw new Error("Invalid protobuf varint in ONNX model");
}

function readSignedInt64(raw: bigint): number {
  const signed = BigInt.asIntN(64, raw);
  if (signed < 0n || signed > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Invalid ONNX tensor dimension");
  }
  return Number(signed);
}

function readLengthDelimited(
  bytes: Uint8Array,
  start: number,
  end: number,
): { slice: Uint8Array; next: number } {
  const { value, next } = readVarint(bytes, start, end);
  if (value > BigInt(end - next)) {
    throw new Error("Truncated length-delimited field in ONNX model");
  }
  const length = Number(value);
  return { slice: bytes.subarray(next, next + length), next: next + length };
}

function skipAllowedScalarOrPacked(bytes: Uint8Array, wireType: number, start: number, end: number): number {
  if (wireType === 0) return readVarint(bytes, start, end).next;
  if (wireType === 1) {
    if (start + 8 > end) throw new Error("Truncated 64-bit field in ONNX model");
    return start + 8;
  }
  if (wireType === 2) return readLengthDelimited(bytes, start, end).next;
  if (wireType === 5) {
    if (start + 4 > end) throw new Error("Truncated 32-bit field in ONNX model");
    return start + 4;
  }
  throw new Error("The converted graph must contain only standard, self-contained ONNX");
}

function walkMessage(
  bytes: Uint8Array,
  onField: (fieldNumber: number, wireType: number, cursor: number, end: number) => number,
): void {
  let cursor = 0;
  const end = bytes.byteLength;
  while (cursor < end) {
    const tag = readVarint(bytes, cursor, end);
    const wireType = Number(tag.value & 0x07n);
    const fieldNumberBig = tag.value >> 3n;
    if (fieldNumberBig <= 0n || fieldNumberBig > 0x1fffffffn) {
      throw new Error("Invalid protobuf field number in ONNX model");
    }
    cursor = onField(Number(fieldNumberBig), wireType, tag.next, end);
  }
}

function rejectNonStandardGraph(): never {
  throw new Error("The converted graph must contain only standard, self-contained ONNX");
}

function verifyStringEntry(slice: Uint8Array): void {
  walkMessage(slice, (field, wire, cursor, end) => {
    if ((field === 1 || field === 2) && wire === 2) {
      const entry = readLengthDelimited(slice, cursor, end);
      utf8Decoder.decode(entry.slice);
      return entry.next;
    }
    return rejectNonStandardGraph();
  });
}

function verifyOperatorSetId(slice: Uint8Array): void {
  let domain = "";
  let version = 0n;
  walkMessage(slice, (field, wire, cursor, end) => {
    if (field === 1 && wire === 2) {
      const entry = readLengthDelimited(slice, cursor, end);
      domain = utf8Decoder.decode(entry.slice);
      return entry.next;
    }
    if (field === 2 && wire === 0) {
      const entry = readVarint(slice, cursor, end);
      version = BigInt.asIntN(64, entry.value);
      return entry.next;
    }
    return rejectNonStandardGraph();
  });
  if ((domain !== "" && domain !== "ai.onnx") || version <= 0n) {
    rejectNonStandardGraph();
  }
}

function verifySelfContainedTensor(slice: Uint8Array): void {
  walkMessage(slice, (field, wire, cursor, end) => {
    if (field === 3 || field === 13) return rejectNonStandardGraph();
    if (field === 14) {
      if (wire !== 0) return rejectNonStandardGraph();
      const loc = readVarint(slice, cursor, end);
      if (loc.value !== ONNX_DATA_LOCATION_DEFAULT) return rejectNonStandardGraph();
      return loc.next;
    }
    if (field === 16 && wire === 2) {
      const meta = readLengthDelimited(slice, cursor, end);
      verifyStringEntry(meta.slice);
      return meta.next;
    }
    if (
      (field === 1 && (wire === 0 || wire === 2))
      || (field === 2 && wire === 0)
      || (field === 4 && (wire === 5 || wire === 2))
      || (field === 5 && (wire === 0 || wire === 2))
      || (field === 6 && wire === 2)
      || (field === 7 && (wire === 0 || wire === 2))
      || (field === 8 && wire === 2)
      || (field === 9 && wire === 2)
      || (field === 10 && (wire === 1 || wire === 2))
      || (field === 11 && (wire === 0 || wire === 2))
      || (field === 12 && wire === 2)
    ) {
      return skipAllowedScalarOrPacked(slice, wire, cursor, end);
    }
    return rejectNonStandardGraph();
  });
}

function verifyAttribute(slice: Uint8Array): void {
  walkMessage(slice, (field, wire, cursor, end) => {
    if (field === 6 || field === 11 || field === 21 || field === 22 || field === 23) {
      return rejectNonStandardGraph();
    }
    if (field === 20) {
      if (wire !== 0) return rejectNonStandardGraph();
      const attrType = readVarint(slice, cursor, end);
      if (FORBIDDEN_ATTR_TYPES.has(attrType.value)) return rejectNonStandardGraph();
      return attrType.next;
    }
    if ((field === 5 || field === 10) && wire === 2) {
      const tensor = readLengthDelimited(slice, cursor, end);
      verifySelfContainedTensor(tensor.slice);
      return tensor.next;
    }
    if (
      ((field === 1 || field === 4 || field === 9 || field === 13 || field === 14 || field === 15) && wire === 2)
      || (field === 2 && wire === 5)
      || (field === 3 && wire === 0)
      || (field === 7 && (wire === 5 || wire === 2))
      || (field === 8 && (wire === 0 || wire === 2))
    ) {
      return skipAllowedScalarOrPacked(slice, wire, cursor, end);
    }
    return rejectNonStandardGraph();
  });
}

function verifyNode(slice: Uint8Array): void {
  let opType = "";
  walkMessage(slice, (field, wire, cursor, end) => {
    if ((field === 1 || field === 2 || field === 3 || field === 6) && wire === 2) {
      return readLengthDelimited(slice, cursor, end).next;
    }
    if (field === 4 && wire === 2) {
      const op = readLengthDelimited(slice, cursor, end);
      opType = utf8Decoder.decode(op.slice);
      return op.next;
    }
    if (field === 5 && wire === 2) {
      const attr = readLengthDelimited(slice, cursor, end);
      verifyAttribute(attr.slice);
      return attr.next;
    }
    if ((field === 7 || field === 8) && wire === 2) {
      const parsed = readLengthDelimited(slice, cursor, end);
      if (utf8Decoder.decode(parsed.slice).length > 0) return rejectNonStandardGraph();
      return parsed.next;
    }
    if (field === 9 && wire === 2) {
      const meta = readLengthDelimited(slice, cursor, end);
      verifyStringEntry(meta.slice);
      return meta.next;
    }
    return rejectNonStandardGraph();
  });
  if (opType.length === 0) rejectNonStandardGraph();
}

function readInitializerFingerprint(slice: Uint8Array): string {
  const dims: number[] = [];
  let dataType = 0n;
  let rawData: Uint8Array | undefined;
  const floatChunks: Uint8Array[] = [];

  walkMessage(slice, (field, wire, cursor, end) => {
    if (field === 3 || field === 13) return rejectNonStandardGraph();
    if (field === 14) {
      if (wire !== 0) return rejectNonStandardGraph();
      const loc = readVarint(slice, cursor, end);
      if (loc.value !== ONNX_DATA_LOCATION_DEFAULT) return rejectNonStandardGraph();
      return loc.next;
    }
    if (field === 1) {
      if (wire === 0) {
        const dim = readVarint(slice, cursor, end);
        dims.push(readSignedInt64(dim.value));
        return dim.next;
      }
      if (wire === 2) {
        const packed = readLengthDelimited(slice, cursor, end);
        let offset = 0;
        while (offset < packed.slice.byteLength) {
          const dim = readVarint(packed.slice, offset, packed.slice.byteLength);
          dims.push(readSignedInt64(dim.value));
          offset = dim.next;
        }
        return packed.next;
      }
      return rejectNonStandardGraph();
    }
    if (field === 2 && wire === 0) {
      const parsedType = readVarint(slice, cursor, end);
      dataType = parsedType.value;
      return parsedType.next;
    }
    if (field === 4) {
      if (wire === 5) {
        if (cursor + 4 > end) throw new Error("Truncated float_data value in ONNX initializer");
        floatChunks.push(slice.subarray(cursor, cursor + 4));
        return cursor + 4;
      }
      if (wire === 2) {
        const packed = readLengthDelimited(slice, cursor, end);
        if (packed.slice.byteLength % 4 !== 0) {
          throw new Error("Unaligned packed float_data in ONNX initializer");
        }
        if (packed.slice.byteLength > 0) floatChunks.push(packed.slice);
        return packed.next;
      }
      return rejectNonStandardGraph();
    }
    if (field === 5 || field === 6 || field === 7 || field === 10 || field === 11) {
      throw new Error("Faithfulness weights must use the publisher's FP32 precision");
    }
    if (field === 9 && wire === 2) {
      if (rawData !== undefined) throw new Error("Duplicate raw_data in ONNX initializer");
      const raw = readLengthDelimited(slice, cursor, end);
      rawData = raw.slice;
      return raw.next;
    }
    if ((field === 8 || field === 12) && wire === 2) {
      return readLengthDelimited(slice, cursor, end).next;
    }
    if (field === 16 && wire === 2) {
      const meta = readLengthDelimited(slice, cursor, end);
      verifyStringEntry(meta.slice);
      return meta.next;
    }
    return rejectNonStandardGraph();
  });

  if (dataType !== ONNX_DATA_TYPE_FLOAT) {
    throw new Error("Faithfulness weights must use the publisher's FP32 precision");
  }
  const expectedBytes = safeElementCount(dims) * 4;
  if (rawData !== undefined && floatChunks.length > 0) {
    throw new Error("Initializer cannot carry both raw_data and float_data");
  }
  if (rawData !== undefined) {
    if (rawData.byteLength !== expectedBytes) {
      throw new Error("ONNX initializer raw_data length does not match its FP32 shape");
    }
    return fingerprint(dims, [rawData]);
  }
  const floatBytes = floatChunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  if (floatBytes !== expectedBytes) {
    throw new Error("ONNX initializer float_data length does not match its FP32 shape");
  }
  return fingerprint(dims, floatChunks);
}

export function verifyOnnxGraphWeights(
  onnxBytes: Uint8Array,
  byWeight: Map<string, Set<string>>,
  expectedNames: Set<string>,
): void {
  let irVersion = 0n;
  let opsetCount = 0;
  let graphSlice: Uint8Array | undefined;

  walkMessage(onnxBytes, (field, wire, cursor, end) => {
    if (field === 20 || field === 25 || field === 26) return rejectNonStandardGraph();
    if (field === 1 && wire === 0) {
      const version = readVarint(onnxBytes, cursor, end);
      irVersion = BigInt.asIntN(64, version.value);
      return version.next;
    }
    if (field === 5 && wire === 0) return readVarint(onnxBytes, cursor, end).next;
    if ((field === 2 || field === 3 || field === 4 || field === 6) && wire === 2) {
      return readLengthDelimited(onnxBytes, cursor, end).next;
    }
    if (field === 7 && wire === 2) {
      if (graphSlice !== undefined) return rejectNonStandardGraph();
      const graph = readLengthDelimited(onnxBytes, cursor, end);
      graphSlice = graph.slice;
      return graph.next;
    }
    if (field === 8 && wire === 2) {
      const opset = readLengthDelimited(onnxBytes, cursor, end);
      verifyOperatorSetId(opset.slice);
      opsetCount += 1;
      return opset.next;
    }
    if (field === 14 && wire === 2) {
      const meta = readLengthDelimited(onnxBytes, cursor, end);
      verifyStringEntry(meta.slice);
      return meta.next;
    }
    return rejectNonStandardGraph();
  });

  if (irVersion <= 0n || opsetCount === 0 || graphSlice === undefined) {
    rejectNonStandardGraph();
  }

  let nodeCount = 0;
  let inputCount = 0;
  let outputCount = 0;
  const matched = new Set<string>();

  walkMessage(graphSlice, (field, wire, cursor, end) => {
    if (field === 15) return rejectNonStandardGraph();
    if (field === 1 && wire === 2) {
      const node = readLengthDelimited(graphSlice!, cursor, end);
      verifyNode(node.slice);
      nodeCount += 1;
      return node.next;
    }
    if (field === 5 && wire === 2) {
      const init = readLengthDelimited(graphSlice!, cursor, end);
      const key = readInitializerFingerprint(init.slice);
      const candidates = byWeight.get(key);
      if (candidates === undefined || candidates.size !== 1) {
        throw new Error("A converted initializer does not identify one original weight");
      }
      const [onlyName] = candidates;
      if (onlyName === undefined || matched.has(onlyName)) {
        throw new Error("A converted initializer does not identify one original weight");
      }
      matched.add(onlyName);
      return init.next;
    }
    if (field === 11 && wire === 2) {
      inputCount += 1;
      return readLengthDelimited(graphSlice!, cursor, end).next;
    }
    if (field === 12 && wire === 2) {
      outputCount += 1;
      return readLengthDelimited(graphSlice!, cursor, end).next;
    }
    if ((field === 2 || field === 10 || field === 13 || field === 14) && wire === 2) {
      return readLengthDelimited(graphSlice!, cursor, end).next;
    }
    if (field === 16 && wire === 2) {
      const meta = readLengthDelimited(graphSlice!, cursor, end);
      verifyStringEntry(meta.slice);
      return meta.next;
    }
    return rejectNonStandardGraph();
  });

  if (nodeCount === 0 || inputCount === 0 || outputCount === 0) {
    rejectNonStandardGraph();
  }
  if (matched.size === 0 || matched.size !== expectedNames.size) {
    throw new Error("The converted graph does not contain all original weights");
  }
}

export function verifyFaithfulnessWeights(
  onnxBytes: Uint8Array,
  safetensorsBytes: Uint8Array,
): void {
  const { byWeight, names } = readSafetensorsWeights(safetensorsBytes);
  verifyOnnxGraphWeights(onnxBytes, byWeight, names);
}

export async function verifyFaithfulnessWeightFiles(
  graphPath: string,
  safetensorsPath: string,
  threads: number,
): Promise<void> {
  const { byWeight, names } = readSafetensorsWeights(await Bun.file(safetensorsPath).bytes());
  verifyOnnxGraphWeights(await Bun.file(graphPath).bytes(), byWeight, names);
  const session = await InferenceSession.create(graphPath, {
    executionProviders: ["cpu"],
    executionMode: "sequential",
    intraOpNumThreads: threads,
  });
  try {
    if (
      session.inputNames.length !== 2
      || !session.inputNames.includes("input_ids")
      || !session.inputNames.includes("attention_mask")
      || session.outputNames.length !== 1
      || session.outputNames[0] !== "logits"
    ) {
      throw new Error("Unexpected faithfulness model inputs or outputs");
    }
  } finally {
    await session.release();
  }
}
