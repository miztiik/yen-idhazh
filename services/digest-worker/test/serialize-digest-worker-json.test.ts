import { expect, test } from "bun:test";
import { serializeDigestWorkerJson } from "../src/serialize-digest-worker-json";

test("worker JSON sorts object keys and escapes non-ASCII text", () => {
  expect(serializeDigestWorkerJson({ z: 1, a: "🌍" })).toBe(
    '{\n  "a": "\\ud83c\\udf0d",\n  "z": 1\n}\n',
  );
});
