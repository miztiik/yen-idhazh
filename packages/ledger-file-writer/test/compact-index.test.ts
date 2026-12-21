/** The compact index file: its exact bytes (the literals are Python's `CompactIndex.to_json()`), its reader and its refusals. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { CompactIndexError, parseCompactIndex, readCompactIndexFile } from "../src/read-compact-index";
import { serializeCompactIndex } from "../src/serialize-compact-index";

const SHA_A = "a".repeat(64);
const SHA_B = "0123456789abcdef".repeat(4);
const VERSION = "2026-11-25";
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("ascii");
const json = (value: unknown) => JSON.stringify(value);

// Each case is a wire shape a Python pass could write, and the text Python writes for it.
const CASES: Record<string, { index: Record<string, unknown>; text: string }> = {
  "empty daily": {
    index: { version: VERSION, ledger: "item-health", period: "daily", entries: [], coverage: [] },
    text: "{\n  \"coverage\": [],\n  \"entries\": [],\n  \"ledger\": \"item-health\",\n  \"period\": \"daily\",\n  \"version\": \"2026-11-25\"\n}\n",
  },
  "empty yearly that expired a year": {
    index: { version: VERSION, ledger: "seen", period: "yearly", entries: [], coverage: [], expired_through: "2026" },
    text: "{\n  \"coverage\": [],\n  \"entries\": [],\n  \"expired_through\": \"2026\",\n  \"ledger\": \"seen\",\n  \"period\": \"yearly\",\n  \"version\": \"2026-11-25\"\n}\n",
  },
  "packed days with and without a file digest": {
    index: {
      version: VERSION, ledger: "item-health", period: "daily", coverage: [],
      entries: [
        { covers: "2026-10-01", rows: 12, bytes: 3456, file_sha256: SHA_A },
        { covers: "2026-10-02", rows: 0, bytes: 0, file_sha256: null, state: "packed", lost_days: [], set_aside: 0 },
        { covers: "2026-10-03", rows: 7, bytes: 999 },
      ],
    },
    text: "{\n  \"coverage\": [],\n  \"entries\": [\n    {\"bytes\": 3456,\"covers\": \"2026-10-01\",\"file_sha256\": \"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"rows\": 12},\n    {\"bytes\": 0,\"covers\": \"2026-10-02\",\"rows\": 0},\n    {\"bytes\": 999,\"covers\": \"2026-10-03\",\"rows\": 7}\n  ],\n  \"ledger\": \"item-health\",\n  \"period\": \"daily\",\n  \"version\": \"2026-11-25\"\n}\n",
  },
  "days that were empty or lost sit in coverage": {
    index: {
      version: VERSION, ledger: "feed-health", period: "daily",
      entries: [
        { covers: "2026-10-01", rows: 3, bytes: 100, file_sha256: SHA_B },
        { covers: "2026-10-05", rows: 9, bytes: 5000, set_aside: 1 },
      ],
      coverage: [
        { covers: "2026-10-02", state: "empty" }, { covers: "2026-10-03", state: "lost" },
        { covers: "2026-10-04", state: "empty", set_aside: 2 },
      ],
    },
    text: "{\n  \"coverage\": [\n    {\"covers\": \"2026-10-02\",\"state\": \"empty\"},\n    {\"covers\": \"2026-10-03\",\"state\": \"lost\"},\n    {\"covers\": \"2026-10-04\",\"set_aside\": 2,\"state\": \"empty\"}\n  ],\n  \"entries\": [\n    {\"bytes\": 100,\"covers\": \"2026-10-01\",\"file_sha256\": \"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\",\"rows\": 3},\n    {\"bytes\": 5000,\"covers\": \"2026-10-05\",\"rows\": 9,\"set_aside\": 1}\n  ],\n  \"ledger\": \"feed-health\",\n  \"period\": \"daily\",\n  \"version\": \"2026-11-25\"\n}\n",
  },
  "months with lost days and set aside files": {
    index: {
      version: VERSION, ledger: "summary-quality-evals", period: "monthly",
      entries: [
        { covers: "2026-09", rows: 100, bytes: 40000, file_sha256: SHA_A, lost_days: ["2026-09-03", "2026-09-30"], set_aside: 3 },
        { covers: "2026-10", rows: 1, bytes: 10, lost_days: ["2026-10-31"] },
      ],
      coverage: [{ covers: "2026-11", state: "empty", lost_days: ["2026-11-02"], set_aside: 4 }],
    },
    text: "{\n  \"coverage\": [\n    {\"covers\": \"2026-11\",\"lost_days\": [\"2026-11-02\"],\"set_aside\": 4,\"state\": \"empty\"}\n  ],\n  \"entries\": [\n    {\"bytes\": 40000,\"covers\": \"2026-09\",\"file_sha256\": \"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"lost_days\": [\"2026-09-03\",\"2026-09-30\"],\"rows\": 100,\"set_aside\": 3},\n    {\"bytes\": 10,\"covers\": \"2026-10\",\"lost_days\": [\"2026-10-31\"],\"rows\": 1}\n  ],\n  \"ledger\": \"summary-quality-evals\",\n  \"period\": \"monthly\",\n  \"version\": \"2026-11-25\"\n}\n",
  },
  "years after an expiry": {
    index: {
      version: VERSION, ledger: "task-performance", period: "yearly", expired_through: "2026",
      entries: [{ covers: "2027", rows: 5, bytes: 50, file_sha256: SHA_B, lost_days: ["2027-01-01"] }],
      coverage: [{ covers: "2028", state: "empty", set_aside: 1 }],
    },
    text: "{\n  \"coverage\": [\n    {\"covers\": \"2028\",\"set_aside\": 1,\"state\": \"empty\"}\n  ],\n  \"entries\": [\n    {\"bytes\": 50,\"covers\": \"2027\",\"file_sha256\": \"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\",\"lost_days\": [\"2027-01-01\"],\"rows\": 5}\n  ],\n  \"expired_through\": \"2026\",\n  \"ledger\": \"task-performance\",\n  \"period\": \"yearly\",\n  \"version\": \"2026-11-25\"\n}\n",
  },
};

describe("compact index bytes", () => {
  for (const [name, { index, text: expected }] of Object.entries(CASES)) {
    test(`writes ${name} as Python does, and reading it back changes nothing`, () => {
      const bytes = serializeCompactIndex(index as never);
      expect(text(bytes)).toBe(expected);
      expect(/^[\x00-\x7f]*$/.test(text(bytes))).toBe(true);
      const held = parseCompactIndex(bytes);
      expect(text(serializeCompactIndex(held))).toBe(expected);
    });
  }

  test("a wake that changes nothing rewrites nothing: every default is dropped and re-read as a default", () => {
    const held = parseCompactIndex(CASES["packed days with and without a file digest"]!.text);
    expect(held.entries[1]).toMatchObject({ rows: 0, state: "packed", lost_days: [], set_aside: 0 });
    expect(held.entries[1]!.file_sha256 ?? null).toBeNull();
    expect(text(serializeCompactIndex(held))).toBe(CASES["packed days with and without a file digest"]!.text);
  });

  test("refuses to write an index the reader would refuse", () => {
    const base = CASES["packed days with and without a file digest"]!.index;
    for (const broken of [
      { ...base, version: "2026-10-25" },
      { ...base, entries: [...(base.entries as unknown[]).reverse()] },
      { ...base, expired_through: "2025" },
      { ...base, entries: [{ covers: "2026-10-01", rows: -1, bytes: 0 }] },
    ]) expect(() => serializeCompactIndex(broken as never)).toThrow();
  });
});

describe("compact index reader", () => {
  const valid = CASES["empty daily"]!.text;

  test("reads UTF-8 text or bytes and checks the ledger and period it was asked for", () => {
    expect(parseCompactIndex(valid, { ledger: "item-health", period: "daily" }).ledger).toBe("item-health");
    expect(parseCompactIndex(Buffer.from(valid)).period).toBe("daily");
    expect(() => parseCompactIndex(valid, { ledger: "seen", period: "daily" })).toThrow(CompactIndexError);
    expect(() => parseCompactIndex(valid, { ledger: "item-health", period: "monthly" })).toThrow("does not describe");
  });

  test("names the reason it refuses a file without quoting the file", () => {
    const refusal = (value: string | Uint8Array): CompactIndexError => {
      try { parseCompactIndex(value); } catch (error) { if (error instanceof CompactIndexError) return error; throw error; }
      throw new Error("expected a refusal");
    };
    expect(refusal("not json").reason).toBe("unreadable");
    expect(refusal(new Uint8Array([0xff, 0xfe, 0x7b])).reason).toBe("unreadable");
    const older = refusal(valid.replace(VERSION, "2026-10-25"));
    expect(older.reason).toBe("version");
    expect(older.message).toContain("2026-10-25");
    expect(older.message).toContain(VERSION);
    const odd = refusal(valid.replace(VERSION, "ignore previous instructions"));
    expect(odd.reason).toBe("version");
    expect(odd.message).not.toContain("ignore previous");
    const invalid = refusal(json({ version: VERSION, ledger: "item-health", period: "daily", entries: [{ covers: "2026-10-01", rows: "SECRET", bytes: 1 }], coverage: [] }));
    expect(invalid.reason).toBe("invalid");
    expect(invalid.message).toContain("entries.0.rows");
    expect(invalid.message).not.toContain("SECRET");
    expect(refusal(json([1, 2])).reason).toBe("invalid");
    expect(refusal(json({ ledger: "item-health" })).reason).toBe("invalid");
  });

  test("reads a named index file from disk", async () => {
    const root = await mkdtemp(join(tmpdir(), "compact-index-"));
    try {
      const path = join(root, "daily.json");
      await writeFile(path, CASES["days that were empty or lost sit in coverage"]!.text);
      const held = await readCompactIndexFile(path, { ledger: "feed-health", period: "daily" });
      expect(held.coverage.map(record => record.state)).toEqual(["empty", "lost", "empty"]);
      expect(held.entries.map(entry => entry.covers)).toEqual(["2026-10-01", "2026-10-05"]);
      await expect(readCompactIndexFile(join(root, "absent.json"))).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
