/** Read only named, bounded Council reporting files and reject bytes from another writer or attempt. */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { measureBytes, readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import {
  ReportSeal, reportIncoming, reportMachineFile, reportSlots,
} from "./council-report-slots";
import type { ReportInvocation, ReportWriter } from "./council-report-slots";

// The Actions step-summary file limit also caps each text input; opaque work files are not rendered.
export const REPORT_BYTES = 1024 * 1024;
const SEAL_BYTES = 4096;
export type Evidence<T> =
  | { state: "missing" | "invalid" }
  | { state: "recorded"; value: T };

export async function observe<T>(read: () => Promise<T | undefined>): Promise<Evidence<T>> {
  try {
    const value = await read();
    return value === undefined ? { state: "missing" } : { state: "recorded", value };
  } catch {
    // Callers render this as rejected evidence, without printing schema inputs or local paths.
    return { state: "invalid" };
  }
}

export function reportText(bytes: Uint8Array) {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}

export async function reportFile(root: string, path: string, limit = REPORT_BYTES) {
  try {
    const info = await lstat(join(root, path));
    if (!info.isFile() || info.size > limit) throw new Error("Council report file is not regular or exceeds its limit");
    return await readCouncilFile(root, path, info.size);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function readSealedReport(
  root: string, artifact: string, invocation: ReportInvocation, writer: ReportWriter,
) {
  const named = `${reportIncoming}/${artifact}`;
  const slots = reportSlots(writer);
  const namedSeal = await reportFile(root, `${named}/${slots.seal}`, SEAL_BYTES);
  const flatSeal = await reportFile(root, `${reportIncoming}/${slots.seal}`, SEAL_BYTES);
  if (namedSeal !== undefined && flatSeal !== undefined) throw new Error("Council report has two delivery locations");
  const bytes = namedSeal ?? flatSeal;
  if (bytes === undefined) return undefined;
  const base = namedSeal === undefined ? reportIncoming : named;
  const seal = ReportSeal.parse(JSON.parse(reportText(bytes)));
  if (!isDeepStrictEqual(seal.invocation, invocation) || !isDeepStrictEqual(seal.writer, writer)) {
    throw new Error("Council report proof is from another invocation or writer");
  }
  const read = async (relative: string | null, expected: ReportSeal["events"]) => {
    if (relative === null && expected === null) return undefined;
    const file = relative === null ? undefined : await reportFile(root, `${base}/${relative}`);
    if (file === undefined ? expected !== null : !isDeepStrictEqual(measureBytes(file), expected)) {
      throw new Error("Council report bytes differ from the producing job's proof");
    }
    return file;
  };
  return {
    base,
    events: () => read(slots.events, seal.events),
    machine: () => read(reportMachineFile, seal.machine),
  };
}
