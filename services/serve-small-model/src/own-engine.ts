/** How is the LiteRT-LM server child started for one model, watched for memory and stopped? */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SmallModel } from "./declare-serving-contracts";

const STARTUP_TAIL_CHARS = 4000;
const KILL_AFTER_MS = 10_000;

// The runtime gets no job secret: only what it needs to find Python, its cache and its own home.
export function runtimeEnvironment(home: string): Record<string, string> {
  const env: Record<string, string> = { LITERT_LM_DIR: home };
  for (const name of ["PATH", "HOME", "TMPDIR", "LANG", "LD_LIBRARY_PATH"]) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

export function runtimeExecutable(): string {
  const executable = Bun.which("litert-lm");
  if (executable === null) throw new Error("litert-lm is not installed");
  return executable;
}

export async function readRuntimeVersion(home: string): Promise<string> {
  const child = Bun.spawn([runtimeExecutable(), "--version"], { env: runtimeEnvironment(home), stderr: "ignore" });
  const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  const version = /\d+\.\d+\.\d+\S*/.exec(output)?.[0];
  if (code !== 0 || version === undefined) throw new Error("litert-lm did not report its version");
  return version;
}

export async function startEngine(input: {
  model: SmallModel; home: string; port: number; startupMs: number; signal: AbortSignal;
}) {
  const { model, home, port, startupMs, signal } = input;
  // A listener already on the port would receive article text meant for our child.
  const occupied = await Bun.connect({ hostname: "127.0.0.1", port, socket: { data() {} } })
    .then(socket => { socket.end(); return true; }, () => false);
  if (occupied) throw new Error(`Port ${port} is already in use, so no engine was started`);
  await mkdir(home, { recursive: true });
  await writeFile(join(home, "config.json"), JSON.stringify({
    default: { backend: "cpu", cpu_thread_count: model.cpu_threads, max_num_tokens: model.context_tokens },
  }));
  const child = Bun.spawn([runtimeExecutable(), "serve", "--host", "127.0.0.1", "--port", String(port)], {
    env: runtimeEnvironment(home), stdin: "ignore", stdout: "ignore", stderr: "pipe",
  });
  // Startup output holds no prompt. Request errors print the prompt, so output is dropped once the server answers.
  let tail = "";
  let answering = false;
  const drained = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of child.stderr) {
      if (!answering) tail = (tail + decoder.decode(chunk, { stream: true })).slice(-STARTUP_TAIL_CHARS);
    }
  })();

  async function stop() {
    if (child.exitCode === null) child.kill("SIGTERM");
    const force = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
    await child.exited;
    clearTimeout(force);
    await drained;
  }

  const origin = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + startupMs;
  // A child killed by a signal has no exit code.
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  try {
    while (true) {
      signal.throwIfAborted();
      if (exited()) throw new Error(`litert-lm serve exited during startup:\n${tail}`);
      const reply = await fetch(`${origin}/v1/models`, { signal: AbortSignal.timeout(2_000) }).catch(() => null);
      if (reply?.ok && !exited()) break;
      if (Date.now() > deadline) throw new Error(`litert-lm serve did not answer in time:\n${tail}`);
      await Bun.sleep(500);
    }
  } catch (error) {
    await stop();
    throw error;
  }
  answering = true;
  tail = "";

  // Linux keeps the child's peak resident memory in its own process table.
  async function peakMemoryBytes(): Promise<number | null> {
    const status = await readFile(`/proc/${child.pid}/status`, "utf8").catch(() => "");
    const kib = /^VmHWM:\s+(\d+) kB$/mu.exec(status)?.[1];
    return kib === undefined ? null : Number(kib) * 1024;
  }

  return { origin, stop, peakMemoryBytes };
}
