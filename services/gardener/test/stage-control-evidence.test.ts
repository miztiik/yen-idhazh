/** Do admitted bytes reach a private source root exactly, at their own paths, and is a path that meets other bytes refused whole? */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ControlAdmissionRefusal } from "../src/declare-control-admission-refusal";
import { stageControlEvidence } from "../src/stage-control-evidence";
import { makeCheckoutRoot, removeCheckoutRoots } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

const OPENING = "state/raw/host-fingerprint/2026/11/30/opening.parquet";
const READING = "state/raw/task-performance/2026/11/30/reading.parquet";
const files = [
  { job: "plan", path: OPENING, bytes: Buffer.from([0, 1, 2, 255, 254]) },
  { job: "history", path: READING, bytes: Buffer.from("the reading") },
] as const;

const stageRoot = async () => join(await makeCheckoutRoot(), "stage");

async function refusalOf(attempt: Promise<unknown>): Promise<ControlAdmissionRefusal> {
  const error = await attempt.then(() => undefined, (caught: unknown) => caught);
  if (!(error instanceof ControlAdmissionRefusal)) throw new Error("Expected a control admission refusal", { cause: error });
  return error;
}

describe("staged evidence", () => {
  test("is each file's own bytes at its own path under the stage root, whatever the bytes are", async () => {
    const root = await stageRoot();

    await stageControlEvidence(root, files);

    expect(await readFile(join(root, ...OPENING.split("/")))).toEqual(files[0].bytes);
    expect(await readFile(join(root, ...READING.split("/")))).toEqual(files[1].bytes);
  });

  test("is left as it is when the same files are staged again, so a rerun in the same folder stages nothing new", async () => {
    const root = await stageRoot();
    await stageControlEvidence(root, files);

    await stageControlEvidence(root, files);

    expect(await readFile(join(root, ...READING.split("/")))).toEqual(files[1].bytes);
  });

  test("is refused whole, naming the runner whose file it was, when a path already holds other bytes", async () => {
    const root = await stageRoot();
    await mkdir(join(root, ...READING.split("/").slice(0, -1)), { recursive: true });
    await writeFile(join(root, ...READING.split("/")), "other bytes");

    const refusal = await refusalOf(stageControlEvidence(root, files));

    expect([refusal.id, refusal.job]).toEqual(["local-bytes-differ", "history"]);
    expect(await readFile(join(root, ...READING.split("/")), "utf8")).toBe("other bytes");
  });

  test("is refused when a folder stands where a file belongs", async () => {
    const root = await stageRoot();
    await mkdir(join(root, ...OPENING.split("/")), { recursive: true });

    const refusal = await refusalOf(stageControlEvidence(root, files));

    expect([refusal.id, refusal.job]).toEqual(["local-bytes-differ", "plan"]);
  });

  test("never writes a path that is not a plain relative one, and writes nothing outside the stage root", async () => {
    const parent = await makeCheckoutRoot();
    const root = join(parent, "stage");

    await expect(stageControlEvidence(root, [{ job: "plan", path: "../escaped.parquet", bytes: Buffer.from("x") }])).rejects.toThrow();
    await expect(stageControlEvidence(root, [{ job: "plan", path: "/absolute/path.parquet", bytes: Buffer.from("x") }])).rejects.toThrow();

    expect(await Bun.file(join(parent, "escaped.parquet")).exists()).toBe(false);
  });
});
