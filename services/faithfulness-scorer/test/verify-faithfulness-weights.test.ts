/** Do the TypeScript asset verifier and settings contracts enforce self-contained FP32 weight parity? */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AssetReceipt } from "../src/declare-faithfulness-api";
import {
  loadFaithfulnessSettings,
  parseFaithfulnessSettings,
} from "../src/load-faithfulness-settings";
import { verifyFaithfulnessWeights } from "../src/verify-faithfulness-weights";

const root = fileURLToPath(new URL("../../../", import.meta.url));

function varint(value: number | bigint): Uint8Array {
  let remaining = BigInt(value);
  const out: number[] = [];
  do {
    let byte = Number(remaining & 0x7fn);
    remaining >>= 7n;
    if (remaining > 0n) byte |= 0x80;
    out.push(byte);
  } while (remaining > 0n);
  return Uint8Array.from(out);
}

function tag(field: number, wire: number): Uint8Array {
  return varint((BigInt(field) << 3n) | BigInt(wire));
}

function concat(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, item) => sum + item.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const item of chunks) {
    out.set(item, offset);
    offset += item.byteLength;
  }
  return out;
}

function bytesField(field: number, payload: Uint8Array): Uint8Array {
  return concat(tag(field, 2), varint(payload.byteLength), payload);
}

function stringField(field: number, text: string): Uint8Array {
  return bytesField(field, new TextEncoder().encode(text));
}

function varintField(field: number, value: number | bigint): Uint8Array {
  return concat(tag(field, 0), varint(value));
}

function fp32Bytes(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  for (let i = 0; i < values.length; i += 1) view.setFloat32(i * 4, values[i]!, true);
  return out;
}

function buildSafetensors(
  tensors: Record<string, { dtype?: string; shape: number[]; values: number[] }>,
  metadata?: Record<string, string>,
): Uint8Array {
  const header: Record<string, unknown> = metadata === undefined ? {} : { __metadata__: metadata };
  const chunks: Uint8Array[] = [];
  let offset = 0;
  for (const [name, item] of Object.entries(tensors)) {
    const raw = fp32Bytes(item.values);
    header[name] = {
      dtype: item.dtype ?? "F32",
      shape: item.shape,
      data_offsets: [offset, offset + raw.byteLength],
    };
    chunks.push(raw);
    offset += raw.byteLength;
  }
  // Intentionally omit 4-byte padding so unaligned tensor offsets are exercised.
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const prefix = new Uint8Array(8);
  new DataView(prefix.buffer).setBigUint64(0, BigInt(headerBytes.byteLength), true);
  return concat(prefix, headerBytes, ...chunks);
}

function buildInitializer(input: {
  name: string;
  dims: number[];
  values: number[];
  dataType?: number;
  useFloatData?: boolean;
  packedDims?: boolean;
  extra?: Uint8Array;
}): Uint8Array {
  const dimsEncoding = input.packedDims
    ? bytesField(1, concat(...input.dims.map(dim => varint(dim))))
    : concat(...input.dims.map(dim => varintField(1, dim)));
  const raw = fp32Bytes(input.values);
  const dataEncoding = input.useFloatData
    ? bytesField(4, raw)
    : bytesField(9, raw);
  return concat(
    dimsEncoding,
    varintField(2, input.dataType ?? 1),
    stringField(8, input.name),
    dataEncoding,
    input.extra ?? new Uint8Array(),
  );
}

function buildModelProto(input: {
  initializers: Uint8Array[];
  nodeExtra?: Uint8Array;
  graphExtra?: Uint8Array;
  modelExtra?: Uint8Array;
  opsetDomain?: string;
}): Uint8Array {
  const node = concat(
    stringField(1, "input_ids"),
    stringField(2, "logits"),
    stringField(4, "MatMul"),
    input.nodeExtra ?? new Uint8Array(),
  );
  const valueInfo = stringField(1, "io");
  const graph = concat(
    bytesField(1, node),
    stringField(2, "main_graph"),
    ...input.initializers.map(init => bytesField(5, init)),
    bytesField(11, valueInfo),
    bytesField(12, valueInfo),
    input.graphExtra ?? new Uint8Array(),
  );
  const opset = concat(
    stringField(1, input.opsetDomain ?? ""),
    varintField(2, 17),
  );
  return concat(
    varintField(1, 8),
    bytesField(7, graph),
    bytesField(8, opset),
    input.modelExtra ?? new Uint8Array(),
  );
}

describe("faithfulness settings and asset receipt contracts", () => {
  test("committed faithfulness-scorer.json parses and keeps no pinned hashes", async () => {
    const raw = await Bun.file(join(root, "config/summary-evals/faithfulness-scorer.json")).json();
    const settings = await loadFaithfulnessSettings(root);
    expect(settings.version).toBe("2026-12-17");
    expect(settings.scoring).toEqual({
      chunk_words: 5000,
      chunk_overlap_words: 500,
      max_windows_per_comparison: 256,
    });
    expect(settings.response).toEqual({
      hhem_full: false,
      include_window_details: false,
    });
    expect(JSON.stringify(raw)).not.toMatch(/[0-9a-f]{40}/);
  });

  test("2026-12-16 settings and receipts remain readable through discriminated unions", () => {
    const migrated = parseFaithfulnessSettings({
      version: "2026-12-16",
      checkpoint: "vectara/hallucination_evaluation_model",
      conversion: "FamiliarTools/HHEM-2.1-Open-onnx",
      foundation: "google/flan-t5-base",
      max_artifact_bytes: 500000000,
      max_tokenizer_bytes: 5000000,
      metadata_timeout_seconds: 180,
      execution: { threads: 2, max_request_bytes: 1048576, request_timeout_ms: 120000 },
    });
    expect(migrated.scoring.chunk_words).toBe(5000);
    expect(migrated.response.hhem_full).toBe(false);
    expect(migrated.execution.body_read_timeout_ms).toBe(5000);

    expect(() => parseFaithfulnessSettings({
      ...migrated,
      version: "2026-12-17",
      scoring: { chunk_words: 500, chunk_overlap_words: 500, max_windows_per_comparison: 10 },
    })).toThrow();

    const receipt20261216 = AssetReceipt.parse({
      version: "2026-12-16",
      graph: "backend/var/faithfulness-scorer/hub/model.onnx",
      tokenizer: "backend/var/faithfulness-scorer/hub/tokenizer.json",
      revision: "a".repeat(40),
      weights_sha256: "b".repeat(64),
      graph_sha256: "c".repeat(64),
      tokenizer_sha256: "d".repeat(64),
      execution: { threads: 2, max_request_bytes: 1048576, request_timeout_ms: 120000 },
    });
    expect(receipt20261216.version).toBe("2026-12-16");
  });
});

describe("verifyFaithfulnessWeights", () => {
  test("accepts exact FP32 weights, 2D transposes, symmetric matrices, and Constant attributes", () => {
    // 2x3 matrix [[1, 2, 3], [4, 5, 6]] transposed in ONNX to 3x2 [[1, 4], [2, 5], [3, 6]]
    const safetensors = buildSafetensors(
      {
        "encoder.proj": { shape: [2, 3], values: [1, 2, 3, 4, 5, 6] },
        "symmetric.weight": { shape: [2, 2], values: [1, 7, 7, 4] },
        "bias": { shape: [3], values: [0.25, -0.5, 1.5] },
      },
      { format: "pt" },
    );
    const int64ConstantTensor = concat(varintField(1, 1), varintField(2, 7), bytesField(9, new Uint8Array(8)));
    const constantAttr = concat(stringField(1, "value"), varintField(20, 4), bytesField(5, int64ConstantTensor));
    const onnx = buildModelProto({
      initializers: [
        buildInitializer({ name: "proj_t", dims: [3, 2], values: [1, 4, 2, 5, 3, 6], packedDims: true }),
        buildInitializer({ name: "sym", dims: [2, 2], values: [1, 7, 7, 4], useFloatData: true }),
        buildInitializer({ name: "b", dims: [3], values: [0.25, -0.5, 1.5] }),
      ],
      nodeExtra: bytesField(5, constantAttr),
    });
    expect(() => verifyFaithfulnessWeights(onnx, safetensors)).not.toThrow();
  });

  test("rejects non-standard ONNX structures, external data, unknown tags, and weight mismatches", () => {
    const safetensors = buildSafetensors({
      "w1": { shape: [2], values: [1.0, 2.0] },
      "w2": { shape: [2], values: [3.0, 4.0] },
    });
    const init1 = buildInitializer({ name: "w1", dims: [2], values: [1.0, 2.0] });
    const init2 = buildInitializer({ name: "w2", dims: [2], values: [3.0, 4.0] });

    // Forbidden ModelProto.functions (tag 25) and training_info (tag 20)
    expect(() => verifyFaithfulnessWeights(
      buildModelProto({ initializers: [init1, init2], modelExtra: bytesField(25, new Uint8Array()) }),
      safetensors,
    )).toThrow("standard, self-contained ONNX");
    expect(() => verifyFaithfulnessWeights(
      buildModelProto({ initializers: [init1, init2], modelExtra: bytesField(20, new Uint8Array()) }),
      safetensors,
    )).toThrow("standard, self-contained ONNX");

    // Forbidden GraphProto.sparse_initializer (tag 15) and unknown GraphProto tag (99)
    expect(() => verifyFaithfulnessWeights(
      buildModelProto({ initializers: [init1, init2], graphExtra: bytesField(15, new Uint8Array()) }),
      safetensors,
    )).toThrow("standard, self-contained ONNX");
    expect(() => verifyFaithfulnessWeights(
      buildModelProto({ initializers: [init1, init2], graphExtra: varintField(99, 1) }),
      safetensors,
    )).toThrow("standard, self-contained ONNX");

    // Forbidden custom NodeProto.domain (tag 7) and subgraph AttributeProto (type=5 GRAPH)
    expect(() => verifyFaithfulnessWeights(
      buildModelProto({ initializers: [init1, init2], nodeExtra: stringField(7, "com.custom") }),
      safetensors,
    )).toThrow("standard, self-contained ONNX");
    expect(() => verifyFaithfulnessWeights(
      buildModelProto({
        initializers: [init1, init2],
        nodeExtra: bytesField(5, concat(stringField(1, "body"), varintField(20, 5))),
      }),
      safetensors,
    )).toThrow("standard, self-contained ONNX");

    // Forbidden TensorProto external_data (tag 13) and data_location=EXTERNAL (tag 14 = 1)
    expect(() => verifyFaithfulnessWeights(
      buildModelProto({
        initializers: [
          buildInitializer({ name: "w1", dims: [2], values: [1.0, 2.0], extra: varintField(14, 1) }),
          init2,
        ],
      }),
      safetensors,
    )).toThrow("standard, self-contained ONNX");

    // Non-FP32 precision refused
    expect(() => verifyFaithfulnessWeights(
      buildModelProto({
        initializers: [
          buildInitializer({ name: "w1", dims: [2], values: [1.0, 2.0], dataType: 10 }),
          init2,
        ],
      }),
      safetensors,
    )).toThrow("FP32 precision");

    // Missing weight / duplicate binding refused
    expect(() => verifyFaithfulnessWeights(
      buildModelProto({ initializers: [init1] }),
      safetensors,
    )).toThrow("all original weights");
    expect(() => verifyFaithfulnessWeights(
      buildModelProto({ initializers: [init1, init1] }),
      safetensors,
    )).toThrow("one original weight");
  });
});
