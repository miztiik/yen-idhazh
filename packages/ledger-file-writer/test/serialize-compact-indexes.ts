/** Serializes compact indexes for the Python byte-equality gate: each case is Python's full dump and Python's own text. */
import { parseCompactIndex } from "../src/read-compact-index";
import { serializeCompactIndex } from "../src/serialize-compact-index";

const cases = await Bun.stdin.json() as Record<string, { dump: unknown; text: string }>;
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("ascii");
const result = Object.fromEntries(Object.entries(cases).map(([name, held]) => [name, {
  from_dump: text(serializeCompactIndex(held.dump as never)),
  from_text: text(serializeCompactIndex(parseCompactIndex(held.text))),
}]));
process.stdout.write(`${JSON.stringify(result)}\n`);
