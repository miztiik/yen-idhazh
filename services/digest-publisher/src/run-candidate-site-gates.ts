/** How is one prepared digest checked against the real built-site gates? */
import { join } from "node:path";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { stopOwnedProcess } from "../../../packages/data-delivery/src/stop-owned-process";
import { checkDigestDay } from "../../../tools/check-publication/src/check-digest-day";
import { checkControl } from "./publisher-base-git";
import type { PublisherBaseControl } from "./publisher-base-git";

export function readSiteBudgetWarning(line: string) {
  const match = /^::warning title=Published site approaching the Pages cap::published site is (\d+) MB, past the (\d+(?:\.\d+)?) MB alarm point, with (\d+) MB left to the Pages cap$/.exec(line);
  if (match === null) return undefined;
  const size_mb = Number(match[1]);
  const budget_mb = Number(match[2]);
  const headroom_mb = Number(match[3]);
  if (!Number.isSafeInteger(size_mb) || !Number.isFinite(budget_mb) || !Number.isSafeInteger(headroom_mb)) return undefined;
  return { code: "PUBLISHER_SITE_BUDGET_WARNING", size_mb, budget_mb, headroom_mb };
}

async function drainGateDiagnostics(stream: ReadableStream<Uint8Array>, maxLineBytes: number) {
  const decoder = new TextDecoder();
  let pending = "";
  let oversized = false;
  for await (const chunk of stream) {
    for (const [index, part] of decoder.decode(chunk, { stream: true }).split("\n").entries()) {
      if (index > 0) {
        if (!oversized) {
          const warning = readSiteBudgetWarning(pending.replace(/\r$/, ""));
          if (warning !== undefined) writeEventLine(warning);
        }
        pending = "";
        oversized = false;
      }
      if (!oversized) {
        pending += part;
        if (Buffer.byteLength(pending) > maxLineBytes) {
          pending = "";
          oversized = true;
        }
      }
    }
  }
  if (!oversized) {
    const warning = readSiteBudgetWarning((pending + decoder.decode()).replace(/\r$/, ""));
    if (warning !== undefined) writeEventLine(warning);
  }
}

async function runOwnedCommand(input: {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  step: "build" | "built-site";
  control: PublisherBaseControl;
  stopTimeoutMs: number;
  maxLineBytes: number;
}): Promise<void> {
  const timeout = AbortSignal.timeout(checkControl(input.control));
  const signal = input.control.signal === undefined ? timeout : AbortSignal.any([input.control.signal, timeout]);
  signal.throwIfAborted();
  const child = Bun.spawn([input.command, ...input.args], {
    cwd: input.cwd, env: input.env, stdin: "ignore", stdout: "ignore", stderr: "pipe",
    ...(process.platform === "win32" ? {} : { detached: true }),
  });
  let stopping: Promise<void> | undefined;
  let stopFailure: unknown;
  const stop = () => {
    stopping ??= stopOwnedProcess(child, input.stopTimeoutMs).catch((error: unknown) => {
      stopFailure = error;
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    });
  };
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    const [outcome] = await Promise.all([
      child.exited, drainGateDiagnostics(child.stderr, input.maxLineBytes),
    ]);
    if (stopping !== undefined) await stopping;
    if (stopFailure !== undefined) throw stopFailure;
    signal.throwIfAborted();
    checkControl(input.control);
    if (outcome !== 0) {
      writeEventLine({
        code: input.step === "build" ? "PUBLISHER_SITE_BUILD_FAILED" : "PUBLISHER_SITE_CHECK_FAILED",
        exit_code: outcome,
      });
      throw new Error(`Site gate ${input.step} failed: ${outcome}`);
    }
  } finally {
    signal.removeEventListener("abort", stop);
    if (child.exitCode === null && child.signalCode === null) stop();
    if (stopping !== undefined) await stopping;
  }
}

type CandidateGateInput = {
  repository: string;
  digestRoot: string;
  stateRoot: string;
  configRoot: string;
  date: string;
  maxFileBytes: number;
  stopTimeoutMs: number;
  control: PublisherBaseControl;
};

export async function checkCandidateDay(input: CandidateGateInput) {
  if (!Number.isSafeInteger(input.stopTimeoutMs) || input.stopTimeoutMs <= 0) {
    throw new Error("Site gate shutdown timeout is invalid");
  }
  const day = await checkDigestDay({
    repositoryRoot: input.repository, configRoot: input.configRoot, digestRoot: input.digestRoot,
    date: input.date, maxFileBytes: input.maxFileBytes, control: input.control,
  });
  checkControl(input.control);
  if (day.status !== "valid") throw new Error(`Candidate day check failed: ${day.faults.join("; ")}`);
}

export async function runCandidateSiteGates(input: CandidateGateInput) {
  await checkCandidateDay(input);
  const frontend = join(input.repository, "frontend");
  const env = { ...process.env, DIGEST_ROOT: input.digestRoot, STATE_ROOT: input.stateRoot };
  const windows = process.platform === "win32";
  await runOwnedCommand({
    command: windows ? (process.env.ComSpec ?? "cmd.exe") : "npm",
    args: windows ? ["/d", "/s", "/c", "npm run build"] : ["run", "build"],
    cwd: frontend, env, step: "build", control: input.control, stopTimeoutMs: input.stopTimeoutMs,
    maxLineBytes: input.maxFileBytes,
  });
  await runOwnedCommand({
    command: process.execPath,
    args: [join(input.repository, "tools", "check-publication", "src", "check-built-site.ts"),
      "--repository-root", input.repository, "--site-tree", join(frontend, "build")],
    cwd: input.repository, env, step: "built-site", control: input.control, stopTimeoutMs: input.stopTimeoutMs,
    maxLineBytes: input.maxFileBytes,
  });
}
