/** Run the real frontend projection within the caller's deadline and byte limit. */
import { execFile } from "node:child_process";

export function runDigestProjector(input: {
  projector: string;
  frontendRoot: string;
  bytes: Buffer;
  maxBytes: number;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<{ exitCode: number; stdout: Buffer }> {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, ["run", "--no-install", input.projector, "--project-day"], {
      cwd: input.frontendRoot,
      encoding: "buffer",
      maxBuffer: input.maxBytes,
      timeout: input.timeoutMs,
      killSignal: "SIGKILL",
      windowsHide: true,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    }, (error, stdout) => {
      if (error === null) resolve({ exitCode: 0, stdout });
      else if (typeof error.code === "number" && !error.killed && !error.signal) {
        resolve({ exitCode: error.code, stdout });
      } else reject(error);
    });
    const stdin = child.stdin;
    if (stdin === null) {
      child.kill("SIGKILL");
      reject(new Error("Staging projector has no input"));
      return;
    }
    stdin.once("error", error => {
      child.kill("SIGKILL");
      reject(error);
    });
    stdin.end(input.bytes);
  });
}
