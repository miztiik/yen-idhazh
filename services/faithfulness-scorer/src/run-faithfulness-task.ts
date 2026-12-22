/** Run one trusted command with an owned, verified local scoring process. */
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRootContext } from "@idhazh/common-contracts";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { superviseHttpChild } from "@idhazh/serve-pipeline-apis/supervise-child";
import {
  AssetReceipt, BINDING_ENV, Binding, GROUP, readIdentity, scorerFailure, Startup, VERSION,
} from "./declare-faithfulness-api";
import { readScoringRuntime } from "./load-faithfulness-model";
import { writeFaithfulnessEvent } from "./write-faithfulness-event";

const directory = "backend/var/faithfulness-scorer";
const failure = scorerFailure();

async function runFaithfulnessTask(command: string[], runUnscoredOnStartupFailure: boolean): Promise<number> {
  if (command.length === 0 || process.env[BINDING_ENV] !== undefined) {
    throw failure.create("FAITHFULNESS_INVALID_CALLER", "A single unbound caller is required");
  }
  const root = process.cwd();
  const context = createRootContext();
  const controller = new AbortController();
  let callerStarted = false;
  let callerExit: number | undefined;
  const stop = () => controller.abort(new Error("Faithfulness task interrupted"));
  async function runCaller(signal: AbortSignal, graceMs: number, binding?: string) {
    signal.throwIfAborted();
    const caller = Bun.spawn(command, {
      cwd: root, stdin: "inherit", stdout: "inherit", stderr: "inherit",
      env: binding === undefined ? process.env : { ...process.env, [BINDING_ENV]: binding },
    });
    callerStarted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopCaller = () => {
      if (caller.exitCode !== null || caller.signalCode !== null || timer !== undefined) return;
      caller.kill("SIGTERM");
      timer = setTimeout(() => {
        if (caller.exitCode === null && caller.signalCode === null) caller.kill("SIGKILL");
      }, graceMs);
    };
    signal.addEventListener("abort", stopCaller, { once: true });
    if (signal.aborted) stopCaller();
    try {
      const code = await caller.exited;
      return caller.signalCode === "SIGINT" ? 130 : caller.signalCode === "SIGTERM" ? 143 : code;
    }
    finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stopCaller);
    }
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const server = await loadHonoSettings(root, GROUP);
    try {
      const assets = AssetReceipt.parse(await Bun.file(`${directory}/verified-assets.json`).json());
      const startup = Startup.parse({
        version: VERSION, group: GROUP, nonce: randomUUID(), server, directory, assets,
        lease: randomBytes(32).toString("hex"),
        run: {
          run_id: process.env.GITHUB_RUN_ID ?? "local", attempt: Number(process.env.GITHUB_RUN_ATTEMPT ?? "1"),
          started_at: new Date().toISOString(), context,
        },
      });
      return await superviseHttpChild({
        root, startup, kind: "TYPESCRIPT_API", failure, supervision: server.supervision,
        signal: controller.signal, maxControlBytes: assets.execution.max_request_bytes,
        serverEntry: fileURLToPath(new URL("./serve-faithfulness-api.ts", import.meta.url)),
        ready: (message, pid, signal) => readApiReadiness({
          message, signal, server, expected: readIdentity(startup, pid),
          context, kind: "TYPESCRIPT_API", failure,
        }),
        awaitRequestSettlement: true,
        async request(origin, signal) {
          signal.throwIfAborted();
          if (origin !== apiOrigin(server)) {
            throw failure.create("FAITHFULNESS_LISTENER_MISMATCH", "Unexpected scorer origin");
          }
          const binding = Binding.parse({
            version: VERSION, lease: startup.lease, revision: assets.revision,
            weights_sha256: assets.weights_sha256,
            graph_sha256: assets.graph_sha256, tokenizer_sha256: assets.tokenizer_sha256,
            request_timeout_ms: assets.execution.request_timeout_ms,
            runtime: readScoringRuntime(),
          });
          const callerSignal = runUnscoredOnStartupFailure ? controller.signal : signal;
          callerExit = await runCaller(
            callerSignal, server.supervision.forced_exit_timeout_ms, JSON.stringify(binding),
          );
          return callerExit;
        },
      });
    } catch (error) {
      if (!runUnscoredOnStartupFailure || controller.signal.aborted) throw error;
      writeFaithfulnessEvent("faithfulness-scorer.lifecycle", context, {
        outcome: callerStarted ? "failed" : "unavailable", code: failure.capture(error).code,
      });
      if (callerExit !== undefined) return callerExit;
      if (callerStarted) throw error;
      return await runCaller(controller.signal, server.supervision.forced_exit_timeout_ms);
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

if (import.meta.main) {
  try {
    const args = Bun.argv.slice(2);
    const allowUnscored = args[0] === "--allow-unscored";
    const [separator, ...command] = allowUnscored ? args.slice(1) : args;
    if (separator !== "--") throw failure.create("FAITHFULNESS_INVALID_CALLER", "Expected -- COMMAND");
    process.exitCode = await runFaithfulnessTask(command, allowUnscored);
  } catch (error) {
    writeFaithfulnessEvent("faithfulness-scorer.lifecycle", createRootContext(), {
      outcome: "failed", code: failure.capture(error).code,
    });
    process.exitCode = 1;
  }
}
