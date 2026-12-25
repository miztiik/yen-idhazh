import { describe, expect, test } from "bun:test";
import { ZipFile } from "yazl";
import { readRetainedArchive } from "../src/read-retained-archive";

async function archive(files: readonly (readonly [string, string, number?])[]): Promise<Buffer> {
  const zip = new ZipFile();
  const chunks: Buffer[] = [];
  zip.outputStream.on("data", chunk => chunks.push(Buffer.from(chunk)));
  const finished = new Promise<Buffer>((resolve, reject) => {
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
  });
  for (const [name, data, mode] of files) {
    zip.addBuffer(Buffer.from(data), name, { compress: false, ...(mode === undefined ? {} : { mode }) });
  }
  zip.end();
  return finished;
}

describe("retained ZIP reader", () => {
  test("reads named members and accounts for ignored members", async () => {
    const bytes = await archive([["selected-articles.json", "{}"], ["parsed-articles.jsonl", "ignore"]]);
    const result = await readRetainedArchive(bytes, { maxExpandedBytes: 8, maxFileBytes: 8, maxMembers: 2 },
      new Set(["selected-articles.json"]));
    expect([...result.files.keys()]).toEqual(["selected-articles.json"]);
    expect(result.expandedBytes).toBe(8);
    await expect(readRetainedArchive(bytes, { maxExpandedBytes: 7, maxFileBytes: 8, maxMembers: 2 },
      new Set(["selected-articles.json"]))).rejects.toThrow();
    await expect(readRetainedArchive(bytes, { maxExpandedBytes: 8, maxFileBytes: 8, maxMembers: 1 })).rejects.toThrow();
    await expect(readRetainedArchive(bytes, { maxExpandedBytes: 8, maxFileBytes: 3, maxMembers: 2 })).rejects.toThrow();
  });

  test("rejects symbolic links and unsafe names even when they are ignored", async () => {
    const link = await archive([["link", "target", 0o120777]]);
    await expect(readRetainedArchive(link, { maxExpandedBytes: 100, maxFileBytes: 100, maxMembers: 2 })).rejects.toThrow();
    const unsafe = await archive([["bad-file", "x"]]);
    let index = 0;
    while ((index = unsafe.indexOf("bad-file", index)) !== -1) {
      unsafe.write("../evilx", index);
      index += 8;
    }
    await expect(readRetainedArchive(unsafe, { maxExpandedBytes: 100, maxFileBytes: 100, maxMembers: 2 }, new Set())).rejects.toThrow();
  });

  test("rejects altered member bytes rather than accepting a readable ZIP", async () => {
    const bytes = await archive([["item", "evidence"]]);
    const offset = bytes.indexOf("evidence");
    expect(offset).toBeGreaterThan(-1);
    bytes[offset] = bytes[offset]! ^ 1;
    await expect(readRetainedArchive(bytes, { maxExpandedBytes: 100, maxFileBytes: 100, maxMembers: 2 })).rejects.toThrow();
  });

  test("verifies the contents of members not selected for staging", async () => {
    const bytes = await archive([["selected", "{}"], ["ignored", "evidence"]]);
    const offset = bytes.indexOf("evidence");
    expect(offset).toBeGreaterThan(-1);
    bytes[offset] = bytes[offset]! ^ 1;
    await expect(readRetainedArchive(bytes, { maxExpandedBytes: 100, maxFileBytes: 100, maxMembers: 2 },
      new Set(["selected"]))).rejects.toThrow();
  });

  test("accepts a member read over multiple stream chunks", async () => {
    const text = "evidence".repeat(20_000);
    const bytes = await archive([["item", text]]);
    const result = await readRetainedArchive(bytes, { maxExpandedBytes: text.length, maxFileBytes: text.length, maxMembers: 1 });
    expect(new TextDecoder().decode(result.files.get("item"))).toBe(text);
  });

  test("stops an in-progress archive read when cancelled", async () => {
    const bytes = await archive([["item", "evidence"]]);
    const controller = new AbortController();
    const reason = new Error("cancelled");
    // The reader asks `only` about each member just before streaming it, so this cancels mid-read.
    const only = new Set(["item"]);
    only.has = () => { controller.abort(reason); return true; };
    await expect(readRetainedArchive(
      bytes, { maxExpandedBytes: 8, maxFileBytes: 8, maxMembers: 1 }, only, controller.signal,
    )).rejects.toBe(reason);
  });
});
