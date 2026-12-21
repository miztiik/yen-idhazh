/** How are same-run JSON and Markdown artifacts atomically written and boundedly read? */
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { z } from "zod";
import { textSha256, WorkflowError } from "./contracts/summary-eval-artifacts.schema";
import type { FailurePhase, ServiceName } from "./contracts/summary-eval-artifacts.schema";

export function writeTextAtomic(destination: string, content: string): void {
  mkdirSync(dirname(destination), { recursive: true });
  const tempPath = `${destination}.tmp-${randomUUID()}`;
  try {
    writeFileSync(tempPath, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    renameSync(tempPath, destination);
  } finally {
    try {
      rmSync(tempPath, { force: true });
    } catch {
      // Best-effort cleanup when rename already moved tempPath.
    }
  }
}

export function writeJsonResult<T>(
  destination: string,
  schema: z.ZodType<T>,
  value: T,
): string {
  const validated = schema.parse(value);
  const serialized = JSON.stringify(validated);
  writeTextAtomic(destination, `${serialized}\n`);
  return textSha256(serialized);
}

export function readBoundedFileBytes(
  filePath: string,
  maxBytes: number,
  options?: { phase?: FailurePhase; service?: ServiceName; tooLargeCode?: "INPUT_TOO_LARGE" | "RESPONSE_TOO_LARGE" | "RECEIPT_INVALID" },
): Buffer {
  const phase = options?.phase ?? "input";
  const service = options?.service ?? "caller";
  const tooLargeCode = options?.tooLargeCode ?? "RECEIPT_INVALID";
  let fd: number;
  try {
    fd = openSync(filePath, "r");
  } catch {
    throw new WorkflowError(
      phase === "input" && tooLargeCode === "INPUT_TOO_LARGE" ? "INPUT_INVALID" : "RECEIPT_INVALID",
      phase,
      service,
    );
  }
  const buffer = Buffer.allocUnsafe(maxBytes + 1);
  let bytesRead = 0;
  try {
    while (bytesRead < buffer.length) {
      const count = readSync(fd, buffer, bytesRead, buffer.length - bytesRead, null);
      if (count === 0) break;
      bytesRead += count;
    }
  } catch {
    throw new WorkflowError("RECEIPT_INVALID", phase, service);
  } finally {
    closeSync(fd);
  }
  if (bytesRead > maxBytes) {
    throw new WorkflowError(tooLargeCode, phase, service);
  }
  return buffer.subarray(0, bytesRead);
}

export function readJsonArtifact<T>(
  filePath: string,
  maxBytes: number,
  schema: z.ZodType<T>,
  phase: FailurePhase = "input",
): { value: T; sha256: string } {
  const bytes = readBoundedFileBytes(filePath, maxBytes, { phase, tooLargeCode: "RECEIPT_INVALID" });
  let text: string;
  let raw: unknown;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    raw = JSON.parse(text);
  } catch {
    throw new WorkflowError("RECEIPT_INVALID", phase);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new WorkflowError("RECEIPT_INVALID", phase);
  }
  const trimmed = text.endsWith("\n") ? text.slice(0, -1) : text;
  return { value: parsed.data, sha256: textSha256(trimmed) };
}
