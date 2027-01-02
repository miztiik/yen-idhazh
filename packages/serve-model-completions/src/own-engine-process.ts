/** How is the child process that holds one model started, asked, watched for memory and stopped? */
import { readFile } from "node:fs/promises";
import { ServingError } from "./declare-serving-failures";

const STARTUP_TAIL_CHARS = 4000;
const KILL_AFTER_MS = 10_000;

// The engine process gets no job secret: only what it needs to run and to load its library.
function engineEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of ["PATH", "HOME", "TMPDIR", "LANG", "LD_LIBRARY_PATH"]) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

function spawnEngineProcess<Answer>(script: string, parseAnswer: (message: unknown) => Answer) {
  let pending: { resolve: (answer: unknown) => void; reject: (error: unknown) => void } | null = null;
  const child = Bun.spawn([process.execPath, "--no-install", script], {
    env: engineEnvironment(), stdin: "ignore", stdout: "ignore", stderr: "pipe",
    ipc(message) {
      pending?.resolve(message);
      pending = null;
    },
    onExit() {
      pending?.reject(new ServingError("MODEL_UNREACHABLE"));
      pending = null;
    },
  });
  // Loading prints no prompt. A refused request can print one, so output is dropped once the model is loaded.
  let tail = "";
  let loaded = false;
  const drained = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of child.stderr) {
      if (!loaded) tail = (tail + decoder.decode(chunk, { stream: true })).slice(-STARTUP_TAIL_CHARS);
    }
  })();
  // A child killed by a signal has no exit code.
  const exited = () => child.exitCode !== null || child.signalCode !== null;

  async function ask(command: object, signal: AbortSignal): Promise<Answer> {
    signal.throwIfAborted();
    if (exited()) throw new ServingError("MODEL_UNREACHABLE");
    // A blocking library call cannot be interrupted, so a request that runs out of time ends the process. The wait
    // ends when the process has exited, so the next request finds it gone and starts a fresh one.
    const abort = () => child.kill("SIGKILL");
    signal.addEventListener("abort", abort, { once: true });
    try {
      const answer = await new Promise((resolve, reject) => {
        pending = { resolve, reject };
        child.send(command);
      });
      return parseAnswer(answer);
    } catch (error) {
      signal.throwIfAborted();
      throw error;
    } finally {
      signal.removeEventListener("abort", abort);
    }
  }

  async function stop() {
    if (!exited()) child.kill("SIGTERM");
    const force = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
    await child.exited;
    clearTimeout(force);
    await drained;
  }

  return {
    ask,
    stop,
    exited,
    startupOutput: () => tail,
    markLoaded() {
      loaded = true;
      tail = "";
    },
    // Linux keeps the process's peak resident memory in its own process table.
    async peakMemoryBytes(): Promise<number | null> {
      const status = await readFile(`/proc/${child.pid}/status`, "utf8").catch(() => "");
      const kib = /^VmHWM:\s+(\d+) kB$/mu.exec(status)?.[1];
      return kib === undefined ? null : Number(kib) * 1024;
    },
  };
}

/** Loads the model in a fresh process, and again in a new one whenever the last process has ended. */
export async function startEngineProcess<Answer>(input: {
  model: string;
  script: string;
  load: object;
  parseAnswer: (message: unknown) => Answer;
  /** Throws when the answer to `load` does not say the model is loaded. */
  confirmLoaded: (answer: Answer) => void;
  signal: AbortSignal;
}) {
  async function load(signal: AbortSignal) {
    const engine = spawnEngineProcess(input.script, input.parseAnswer);
    try {
      input.confirmLoaded(await engine.ask(input.load, signal));
    } catch (error) {
      const output = engine.startupOutput();
      await engine.stop();
      throw new Error(`The engine process did not load ${input.model}: ${error instanceof Error ? error.message : error}\n${output}`);
    }
    engine.markLoaded();
    return engine;
  }

  let engine = await load(input.signal);
  let peak: number | null = null;

  return {
    async ask(command: object, signal: AbortSignal): Promise<Answer> {
      // A timeout or a crash ended the last process, so this request gets a fresh one.
      if (engine.exited()) engine = await load(signal);
      const answer = await engine.ask(command, signal);
      const measured = await engine.peakMemoryBytes();
      if (measured !== null) peak = Math.max(peak ?? 0, measured);
      return answer;
    },
    peakMemoryBytes: async () => peak,
    stop: () => engine.stop(),
  };
}
