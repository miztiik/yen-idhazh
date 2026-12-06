/** Save exact calibration template-request bytes only from a verified private local task. */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const MAX_CAPTURE_BYTES = 65_536;
const exec = promisify(execFile);
const CALIBRATION_DIRECTORY_PREFIX = "guardrails-calibration-";

export type CalibrationRequestCapture = (files: readonly {
  relativePath: string;
  text: string;
}[]) => Promise<(serialized: string) => Promise<void>>;

export function assertPrivateCalibrationTask(): number {
  const uid = process.getuid?.();
  if (process.platform === "win32" || uid === undefined ||
      process.env.CI || process.env.GITHUB_ACTIONS || process.env.GITHUB_RUN_ID) {
    throw new Error("Raw calibration capture requires a private local task with owner-only file permissions");
  }
  return uid;
}

export function createCalibrationRequestCapture(root: string, configRoot: string): CalibrationRequestCapture {
  const uid = assertPrivateCalibrationTask();
  if (resolve(root, "config") !== configRoot) {
    throw new Error("Calibration capture requires the checkout's committed config root");
  }
  return async files => {
    const options = { cwd: root, maxBuffer: MAX_CAPTURE_BYTES };
    const head = (await exec("git", ["rev-parse", "--verify", "HEAD"], options)).stdout.trim();
    for (const file of files) {
      if (!/^(?:[a-zA-Z0-9_-]+\/)+[a-zA-Z0-9_.-]+$/.test(file.relativePath) ||
          Buffer.byteLength(file.text) > MAX_CAPTURE_BYTES) {
        throw new Error("Calibration capture requires bounded, checkout-relative fixture files");
      }
      let tracked: string;
      try {
        tracked = (await exec("git", ["cat-file", "blob", `${head}:config/${file.relativePath}`], options)).stdout;
      } catch {
        throw new Error("Calibration capture requires tracked fixture files");
      }
      if (tracked !== file.text) throw new Error("Calibration capture refuses modified fixture files");
    }
    const directory = await mkdtemp(join(root, "backend", "var", CALIBRATION_DIRECTORY_PREFIX));
    const identity = await lstat(directory);
    if (!identity.isDirectory() || identity.uid !== uid || (identity.mode & 0o077) !== 0) {
      throw new Error("Calibration capture refused a directory without owner-only permissions");
    }
    return async body => {
      if (Buffer.byteLength(body) > MAX_CAPTURE_BYTES) throw new Error("Calibration capture exceeds its byte limit");
      await writeFile(join(directory, `${randomUUID()}.json`), body, { flag: "wx", mode: 0o600 });
    };
  };
}
