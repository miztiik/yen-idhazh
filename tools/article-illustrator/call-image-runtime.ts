/** Supervise one model's authenticated local server and submit text-only native jobs. */
import { randomBytes } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { IllustratorError } from "./declare-batch";
import type { ModelId, RenderedImage, SamplingWindow, StoryTask } from "./declare-batch";
import type { ModelProfile, Settings } from "./load-settings";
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
  progress: z.object({ stage: z.string(), pass: z.number().int() }).optional(),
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

export type Generation = {
  image: RenderedImage;
  started: number | null;
  ended: number | null;
  sampling: SamplingWindow | null;
};
export class InvalidImageError extends Error {}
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
}): Promise<ImageWorker> {
  const { id, server, args, profile, limits, threads, runDir, signal } = options;
  const origin = profile.base_url;
  const keyFile = join(runDir, `${id}.key`);
  const key = randomBytes(32).toString("hex");
  await writeFile(keyFile, `${key}\n`, { flag: "wx", mode: 0o600 });
  let close: ImageWorker["close"] = async () => { await unlink(keyFile); };
  try {
    const port = new URL(origin).port;
    const { SystemRoot, TEMP, TMP, TMPDIR } = process.env;
    const child = Bun.spawn([
      server, "--listen-ip", "127.0.0.1", "--listen-port", port, "--autodl", "off",
      "--api-key-file", keyFile, "--threads", String(threads), ...args,
    ], {
      cwd: dirname(server), env: { SystemRoot, TEMP, TMP, TMPDIR, LD_LIBRARY_PATH: dirname(server) },
      stdin: "ignore", stdout: "ignore", stderr: "ignore",
    });
    close = async () => {
      if (child.exitCode === null) {
        child.kill();
        if (!await waitForExit(child, limits.shutdown_ms)) {
          child.kill("SIGKILL");
          if (!await waitForExit(child, limits.shutdown_ms)) {
            throw new IllustratorError(`Cannot confirm shutdown of image worker ${id}.`);
          }
        }
      }
      await unlink(keyFile);
    };
    const startup = AbortSignal.any([signal, AbortSignal.timeout(limits.startup_ms)]);
    for (;;) {
      startup.throwIfAborted();
      if (child.exitCode !== null) throw new IllustratorError(`Image worker ${id} exited during startup.`);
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
          break;
        }
        await sleep(limits.poll_ms, undefined, { signal: startup });
      }
    }
    return {
      close,
      async generate(task, jobSignal) {
        const maxBytes = envelopeBytes + 4 * Math.ceil(limits.max_png_bytes / 3);
        const accepted = jobAck.parse(await requestJson(
          origin, "/sdcpp/v1/img_gen", jobSignal, envelopeBytes, key, createImageRequest(task, profile, limits),
        ));
        const route = `/sdcpp/v1/jobs/${accepted.id}`;
        let pass: number | undefined;
        let sampling: SamplingWindow | null = null;
        try {
          for (;;) {
            const sent = observedNow();
            const status = jobStatus.parse(await requestJson(origin, route, jobSignal, maxBytes, key));
            const received = observedNow();
            if (status.id !== accepted.id) throw new IllustratorError("The worker returned a different image job.");
            if (status.status === "completed") {
              const encoded = status.result?.images[0]?.b64_json;
              try {
                if (!encoded) throw new IllustratorError("Completed image job did not return a PNG.");
                return {
                  image: validateImage(encoded, limits), started: status.started, ended: status.completed, sampling,
                };
              } catch (error) {
                throw new InvalidImageError("Cannot validate worker PNG.", { cause: error });
              }
            }
            if (status.status === "failed" || status.status === "cancelled") {
              throw new IllustratorError("The local image job ended without an image.");
            }
            if (status.status === "generating" && status.progress?.stage === "sampling") {
              sampling = sampling && pass === status.progress.pass
                ? { first: sampling.first, last: sent } : { first: received, last: received };
              pass = status.progress.pass;
            }
            await sleep(limits.poll_ms, undefined, { signal: jobSignal });
          }
        } catch (error) {
          await requestJson(origin, `${route}/cancel`, AbortSignal.timeout(limits.shutdown_ms), envelopeBytes, key, {})
            .catch(() => child.kill());
          throw error;
        }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
