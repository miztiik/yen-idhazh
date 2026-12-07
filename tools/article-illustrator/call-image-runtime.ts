/** Supervise one model's authenticated local server and submit text-only native jobs. */
import { randomBytes } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { IllustratorError, noGeneration } from "./declare-batch";
import type { GenerationEvidence, ModelId, RenderedImage, StoryTask, WorkerEvidence } from "./declare-batch";
import type { ModelProfile, Settings } from "./load-settings";
import { observeResidentMemory, runtimeExit, useProgress, watchNativeOutput } from "./observe-runtime";
import { validateImage } from "./validate-image";

export const imageJobId = z.string().regex(/^job_[0-9a-f]{1,16}_[0-9a-f]{8,16}$/);
const jobAck = z.object({ id: imageJobId, kind: z.literal("img_gen") });
const timestamp = z.number().int().nonnegative().max(8.64e15).nullable();
const jobStatus = z.object({
  id: imageJobId,
  kind: z.literal("img_gen"),
  status: z.enum(["queued", "generating", "completed", "failed", "cancelled"]),
  started: timestamp,
  completed: timestamp,
  progress: z.object({
    stage: z.string(), pass: z.number().int(),
    completed: z.number().int().nonnegative().safe().nullish(),
    total: z.number().int().nonnegative().safe().nullish(),
    stage_elapsed_ms: z.number().finite().nonnegative().optional(),
  }).optional(),
  result: z.object({
    output_format: z.literal("png"),
    images: z.array(z.object({ b64_json: z.string() })).length(1),
  }).nullish(),
});
const readySchema = z.object({ data: z.array(z.object({ id: z.literal("sd-cpp-local") })).min(1) });
const envelopeBytes = 64 * 1024;
const observedNow = () => performance.timeOrigin + performance.now();

class RuntimeError extends Error {
  constructor(readonly status: number) {
    super("Local image worker refused the request.");
  }
}

function requestJson(
  origin: string, path: string, signal: AbortSignal, maxBytes: number, key?: string, body?: object,
): Promise<unknown> {
  const encoded = body === undefined ? undefined : JSON.stringify(body);
  const headers = {
    ...(key === undefined ? {} : { authorization: `Bearer ${key}` }),
    ...(encoded === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(encoded) }),
  };
  return new Promise((resolve, reject) => {
    const req = request(new URL(path, origin), { method: encoded === undefined ? "GET" : "POST", headers, signal, agent: false }, res => {
      const status = res.statusCode ?? 0;
      if (status < 200 || status >= 300) {
        res.destroy();
        reject(new RuntimeError(status));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          res.destroy(new IllustratorError("Local image response exceeded its byte limit."));
          return;
        }
        chunks.push(chunk);
      });
      res.once("error", reject);
      res.once("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown);
        } catch (error) {
          reject(error);
        }
      });
    });
    req.once("error", reject);
    req.end(encoded);
  });
}

export type Generation = GenerationEvidence & {
  image: RenderedImage;
};
export class InvalidImageError extends Error {}
export class GenerationError extends Error {
  constructor(readonly evidence: GenerationEvidence, readonly accepted: boolean, cause: unknown) {
    super("The native image request did not return a verified image.", { cause });
  }
}
export type ImageWorker = {
  generate(task: StoryTask, signal: AbortSignal): Promise<Generation>;
  close(): Promise<void>;
};

export function createImageRequest(task: StoryTask, profile: ModelProfile, limits: Settings["limits"]) {
  if (task.prompt === null || /[<>]|\p{Cc}|\p{Cf}/u.test(task.prompt.text)) {
    throw new IllustratorError("The task does not have an admissible image prompt.");
  }
  return {
    prompt: task.prompt.text,
    negative_prompt: "",
    seed: task.seed,
    width: limits.width,
    height: limits.height,
    batch_count: 1,
    embed_image_metadata: false,
    sample_params: {
      scheduler: profile.sampling.scheduler,
      sample_method: profile.sampling.method,
      sample_steps: profile.sampling.steps,
      ...(profile.sampling.sigmas ? { custom_sigmas: profile.sampling.sigmas } : {}),
      guidance: { txt_cfg: profile.sampling.cfg },
    },
  };
}

async function waitForExit(child: { exited: Promise<number> }, ms: number) {
  return Promise.race([child.exited.then(() => true), sleep(ms, false, { ref: false })]);
}

export async function startImageWorker(options: {
  id: ModelId; server: string; args: readonly string[]; profile: ModelProfile;
  limits: Settings["limits"]; threads: number; runDir: string; signal: AbortSignal;
  logLevel: Settings["runtime"]["log_level"]; evidence: WorkerEvidence;
}): Promise<ImageWorker> {
  const { id, server, args, profile, limits, threads, runDir, signal, logLevel, evidence } = options;
  const origin = profile.base_url;
  const keyFile = join(runDir, `${id}.key`);
  const key = randomBytes(32).toString("hex");
  await writeFile(keyFile, `${key}\n`, { flag: "wx", mode: 0o600 });
  let close: ImageWorker["close"] = async () => { await unlink(keyFile); };
  try {
    const port = new URL(origin).port;
    const { SystemRoot, TEMP, TMP, TMPDIR } = process.env;
    const launch = performance.now();
    const child = Bun.spawn([
      server, "--listen-ip", "127.0.0.1", "--listen-port", port, "--autodl", "off",
      "--api-key-file", keyFile, "--threads", String(threads), "--log-level", logLevel, ...args,
    ], {
      cwd: dirname(server), env: { SystemRoot, TEMP, TMP, TMPDIR, LD_LIBRARY_PATH: dirname(server) },
      stdin: "ignore", stdout: "pipe", stderr: "pipe",
    });
    const output = Promise.allSettled([
      watchNativeOutput(Readable.fromWeb(child.stdout), evidence),
      watchNativeOutput(Readable.fromWeb(child.stderr), evidence),
    ]);
    let peakAvailable = true;
    const observePeak = async () => {
      if (peakAvailable) {
        await observeResidentMemory(child.pid, evidence).catch(() => { peakAvailable = false; });
      }
    };
    close = async () => {
      await observePeak();
      const expected = child.exitCode === null && child.signalCode === null;
      if (expected) {
        child.kill();
        if (!await waitForExit(child, limits.shutdown_ms)) {
          child.kill("SIGKILL");
          if (!await waitForExit(child, limits.shutdown_ms)) {
            throw new IllustratorError(`Cannot confirm shutdown of image worker ${id}.`);
          }
        }
      }
      evidence.exit = runtimeExit(child.exitCode, child.signalCode, expected);
      await unlink(keyFile);
      if ((await output).some(stream => stream.status === "rejected")) {
        throw new IllustratorError(`Native diagnostic stream failed for ${id}.`);
      }
    };
    const startup = AbortSignal.any([signal, AbortSignal.timeout(limits.startup_ms)]);
    for (;;) {
      startup.throwIfAborted();
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new IllustratorError(`Image worker ${id} exited during startup.`);
      }
      try {
        await requestJson(origin, "/v1/models", startup, envelopeBytes);
        throw new IllustratorError(`Image worker ${id} did not require authentication.`);
      } catch (error) {
        if (error instanceof IllustratorError) throw error;
        if (error instanceof RuntimeError && error.status === 401) {
          const authenticated = await requestJson(origin, "/v1/models", startup, envelopeBytes, key);
          if (!readySchema.safeParse(authenticated).success || child.exitCode !== null) {
            throw new IllustratorError(`Image worker ${id} did not confirm its configured model.`);
          }
          evidence.readyMs = Math.round(performance.now() - launch);
          await observePeak();
          break;
        }
        await sleep(limits.poll_ms, undefined, { signal: startup });
      }
    }
    return {
      close,
      async generate(task, jobSignal) {
        const maxBytes = envelopeBytes + 4 * Math.ceil(limits.max_png_bytes / 3);
        const request = createImageRequest(task, profile, limits);
        const submittedAt = performance.now();
        const observed = { ...noGeneration };
        let route: string | undefined;
        let pass: number | undefined;
        try {
          const accepted = jobAck.parse(await requestJson(
            origin, "/sdcpp/v1/img_gen", jobSignal, envelopeBytes, key, request,
          ));
          route = `/sdcpp/v1/jobs/${accepted.id}`;
          for (;;) {
            const sent = observedNow();
            const status = jobStatus.parse(await requestJson(origin, route, jobSignal, maxBytes, key));
            const received = observedNow();
            if (status.id !== accepted.id) throw new IllustratorError("The worker returned a different image job.");
            observed.started = status.started;
            observed.ended = status.completed;
            if (status.progress) useProgress(observed, status.progress);
            await observePeak();
            if (status.status === "completed") {
              const encoded = status.result?.images[0]?.b64_json;
              try {
                if (!encoded) throw new IllustratorError("Completed image job did not return a PNG.");
                const image = validateImage(encoded, limits);
                return { ...observed, elapsedMs: Math.round(performance.now() - submittedAt), image };
              } catch (error) {
                throw new InvalidImageError("Cannot validate worker PNG.", { cause: error });
              }
            }
            if (status.status === "failed" || status.status === "cancelled") {
              throw new IllustratorError("The local image job ended without an image.");
            }
            if (status.status === "generating" && status.progress?.stage === "sampling") {
              observed.sampling = observed.sampling && pass === status.progress.pass
                ? { first: observed.sampling.first, last: sent } : { first: received, last: received };
              pass = status.progress.pass;
            }
            await sleep(limits.poll_ms, undefined, { signal: jobSignal });
          }
        } catch (error) {
          observed.elapsedMs = Math.round(performance.now() - submittedAt);
          if (route) {
            await requestJson(origin, `${route}/cancel`, AbortSignal.timeout(limits.shutdown_ms), envelopeBytes, key, {})
              .catch(() => child.kill());
          }
          throw new GenerationError(observed, route !== undefined, error);
        }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
