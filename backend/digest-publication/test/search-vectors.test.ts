/** Do packed vectors and month offsets retain the existing Python wire format? */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  SEARCH_DIMENSIONS, SEARCH_DTYPE, mergeEmbeddings, packDigestVectors, packVector, quantiseVector, vectorBytes,
} from "../src/pack-digest-vectors";
import { buildMonthSearchIndex, serializeMonthSearchIndex } from "../src/build-month-search-index";
import type { DigestEmbeddings } from "../src/pack-digest-vectors";

const encoder = { model_id: "configured-search-model" };

function python(script: string, input: unknown): string {
  const backend = fileURLToPath(new URL("../../", import.meta.url));
  const result = spawnSync("python", ["-X", "utf8", "-c", script, backend], { input: JSON.stringify(input), encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr || "Python failed");
  return result.stdout;
}

function block(vectors: Record<string, string>, overrides: Partial<DigestEmbeddings> = {}): DigestEmbeddings {
  return { model_id: encoder.model_id, dimensions: SEARCH_DIMENSIONS, dtype: SEARCH_DTYPE, vectors, ...overrides };
}

describe("digest vector packing", () => {
  test("matches Python round-to-even, clamping, and signed byte encoding", () => {
    const cases = [-2, -1, -3.5 / 127, -2.5 / 127, -1.5 / 127, -0.5 / 127,
      0, 0.5 / 127, 1.5 / 127, 2.5 / 127, 3.5 / 127, 1, 2];
    const vector = Array.from({ length: SEARCH_DIMENSIONS }, (_, i) => cases[i % cases.length]!);
    const expected = python(
      "import json,sys; sys.path.insert(0,sys.argv[1]); from idhazh.pack_vectors import to_base64; print(to_base64(json.load(sys.stdin)))",
      vector,
    ).trim();
    expect(packVector(vector)).toBe(expected);
    expect([...quantiseVector(vector).slice(0, cases.length)]).toEqual([129, 129, 252, 254, 254, 0, 0, 0, 2, 2, 4, 127, 127]);
    expect(() => packVector([0])).toThrow();
    expect(() => packVector(Array(SEARCH_DIMENSIONS).fill(NaN))).toThrow();
    expect(() => packDigestVectors(["a"], [], encoder)).toThrow();
    expect(packDigestVectors(["a"], [vector], encoder)).toEqual(block({ a: expected }));
    expect(packDigestVectors(["a"], [vector], { model_id: "another-model" }).model_id).toBe("another-model");
    expect(vectorBytes("AA==\n", 1)).toBeNull();
    expect(vectorBytes("AB==", 1)).toEqual(Buffer.from([0]));
  });

  test("retains earlier vectors and only merges matching identities", () => {
    const previous = block({ old: "original", shared: "before" });
    const current = block({ shared: "after", fresh: "new" });
    expect(mergeEmbeddings(previous, null)).toEqual(previous);
    expect(mergeEmbeddings(previous, current)?.vectors).toEqual({ old: "original", shared: "after", fresh: "new" });
    expect(mergeEmbeddings(previous, block({ fresh: "new" }, { dimensions: 2 }))?.vectors).toEqual({ fresh: "new" });
  });

  test("rejects duplicate item IDs rather than overwriting a vector", () => {
    const vector = Array(SEARCH_DIMENSIONS).fill(0);
    expect(() => packDigestVectors(["ai-01", "ai-01"], [vector, vector], encoder)).toThrow("duplicate item IDs");
  });
});

describe("month search index", () => {
  test("rebuilds ordered dense offsets with existing bytes, gaps and mixed model days", () => {
    const first = Buffer.alloc(SEARCH_DIMENSIONS, 3).toString("base64");
    const next = Buffer.alloc(SEARCH_DIMENSIONS, 253).toString("base64");
    const days = [
      { date: "2026-08-23", items: [{ item_id: "ai-06", title: "Later" }], embeddings: block({ "ai-06": next }) },
      { date: "2026-08-22", items: [{ item_id: "ai-05", title: "Old" }], embeddings: block({ "ai-05": first }, { model_id: "other" }) },
      { date: "2026-08-21", items: [
        { item_id: "ai-01", title: "Caf\u00e9 \ud83c\udf1f", vertical: "ai" },
        { item_id: "ai-02", title: "Missing" },
        { item_id: "ai-03", title: "Malformed" },
        { item_id: "ai-04", title: "Short" },
      ], embeddings: block({ "ai-01": first, "ai-03": `${first}!`, "ai-04": "AA==" }) },
    ];
    const { index, vectors } = buildMonthSearchIndex("2026-08", days, encoder);
    expect(index.entries.map((entry) => entry.vector)).toEqual([0, null, null, null, null, SEARCH_DIMENSIONS]);
    expect(Buffer.from(vectors)).toEqual(Buffer.concat([Buffer.from(first, "base64"), Buffer.from(next, "base64")]));
    expect(index.entries[0]!.vertical).toBe("ai");
    expect(index.entries[1]).not.toHaveProperty("vertical");
    const serialized = serializeMonthSearchIndex(index);
    const expected = JSON.parse(python(`
import base64, json, sys
from types import SimpleNamespace
sys.path.insert(0, sys.argv[1])
from idhazh.assemble import build_search_index
source = json.load(sys.stdin)
days = [SimpleNamespace(date=day["date"],
    items=[SimpleNamespace(**({"vertical": None} | item)) for item in day["items"]],
    embeddings=SimpleNamespace(**day["embeddings"]) if day.get("embeddings") else None)
    for day in source]
index, vectors = build_search_index("2026-08", days)
print(json.dumps({"index": index.to_json(), "vectors": base64.b64encode(vectors).decode()}))
`, days));
    expect(serialized).toBe(expected.index);
    expect(Buffer.from(vectors).toString("base64")).toBe(expected.vectors);
    expect(buildMonthSearchIndex("2026-08", days, encoder)).toEqual({ index, vectors });
  }, 30000);

  test("chooses the newest nonempty block, falls back on empty months and refuses duplicate addresses", () => {
    const older = block({ "ai-01": "AQI=" }, { model_id: "older", dimensions: 2 });
    const built = buildMonthSearchIndex("2026-08", [
      { date: "2026-08-01", items: [{ item_id: "ai-01", title: "A" }], embeddings: older },
      { date: "2026-08-02", items: [], embeddings: block({}) },
    ], encoder);
    expect(built.index.model_id).toBe("older");
    expect([...built.vectors]).toEqual([1, 2]);
    expect(buildMonthSearchIndex("2026-08", [], encoder).index.model_id).toBe(encoder.model_id);
    expect(buildMonthSearchIndex("2026-08", [], { model_id: "another-model" }).index.model_id).toBe("another-model");
    expect(() => buildMonthSearchIndex("2026-08", [{ date: "2026-09-01", items: [] }], encoder)).toThrow();
    expect(() => buildMonthSearchIndex("2026-08", [{ date: "2026-08-01", items: [
      { item_id: "ai-01", title: "A" }, { item_id: "ai-01", title: "A" },
    ] }], encoder)).toThrow();
  });

  test("emits diagnostics for malformed stored bytes without printing vector content", () => {
    const modulePath = fileURLToPath(new URL("../src/build-month-search-index.ts", import.meta.url));
    const code = `import {buildMonthSearchIndex} from ${JSON.stringify(modulePath)};
      buildMonthSearchIndex("2026-08", [{
        date:"2026-08-01", items:[{item_id:"ai-01",title:"A"}],
        embeddings:{model_id:"model",dimensions:2,dtype:"int8",vectors:{"ai-01":"secret!"}}
      }], {model_id:"model"});`;
    const result = spawnSync(process.execPath, ["-e", code], { encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stderr.trim())).toEqual({
      event: "search-index.invalid-vector", date: "2026-08-01", item_id: "ai-01", dimensions: 2,
    });
    expect(result.stderr).not.toContain("secret");
  });
});
