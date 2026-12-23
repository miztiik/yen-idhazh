/** Record byte identity from one direct HEAD for each source at the Hub's mutable channel. */
import { request } from "node:https";
import { CommitShaSchema, type OperationMetadata } from "@idhazh/common-contracts";
import {
  LLAMA_SERVING_CONTRACT_VERSION, ModelObservationSchema, type ModelObservation,
} from "@idhazh/common-contracts/schemas/llama-serving";
import type { ServingPreset, ServingSettings } from "./load-serving-settings";
import { recordServingAssets } from "./record-serving-assets";

type HeadReply = { status: number; headers: readonly string[] };
type HeadRequest = (url: URL, maxHeaderBytes: number, signal: AbortSignal) => Promise<HeadReply>;
type Source = ServingPreset["files"][number];
const LINKED_STATUS = new Set([200, 301, 302, 303, 307, 308]);
const OBSERVED_HEADERS = new Set(["x-repo-commit", "x-linked-etag", "x-linked-size", "etag", "content-length"]);

export function modelAssetUrl(source: Source, settings: ServingSettings, download = false): URL {
  // `resolve/main` is the mutable Hub protocol route, never a URL or revision from a HEAD reply.
  const url = new URL(settings.assets.model_hub_origin);
  url.pathname = `/${source.repo}/resolve/main/${source.file}`;
  if (download) url.searchParams.set("download", "true");
  return url;
}

const requestModelHead: HeadRequest = (url, maxHeaderSize, signal) =>
  new Promise((resolve, reject) => {
    request(url, {
      method: "HEAD", agent: false, maxHeaderSize, signal, headers: { "accept-encoding": "identity" },
    }, reply => {
      const { statusCode, rawHeaders } = reply;
      resolve({ status: statusCode ?? 0, headers: rawHeaders });
      reply.destroy();
    }).once("error", reject).end();
  });

function observeFile(source: Source, reply: HeadReply, maxHeaderBytes: number) {
  const headers = new Map<string, string>();
  const refused = () => new Error(`Model source did not supply usable byte metadata for ${source.file}`);
  let size = 0;
  for (let i = 0; i < reply.headers.length; i += 2) {
    const name = reply.headers[i]?.toLowerCase();
    const value = reply.headers[i + 1];
    if (name === undefined || value === undefined) throw refused();
    size += Buffer.byteLength(name) + Buffer.byteLength(value) + 4;
    if (size > maxHeaderBytes) throw refused();
    if (!OBSERVED_HEADERS.has(name)) continue;
    if (headers.has(name)) throw refused();
    headers.set(name, value);
  }

  const revision = headers.get("x-repo-commit");
  const linked = headers.has("x-linked-etag") || headers.has("x-linked-size");
  if (!(linked ? LINKED_STATUS.has(reply.status) : reply.status === 200)) throw refused();
  const bytes = headers.get(linked ? "x-linked-size" : "content-length");
  const etag = headers.get(linked ? "x-linked-etag" : "etag");
  const digest = /^"([a-f0-9]+)"$/u.exec(etag ?? "")?.[1] ?? etag;
  const byte_count = bytes !== undefined && /^[1-9]\d*$/u.test(bytes) ? Number(bytes) : NaN;
  // A cached plain file can have linked headers while keeping its Git blob ID.
  const kind = linked && !CommitShaSchema.safeParse(digest).success ? "sha256" : "git-blob";
  return { ...source, revision, byte_count, content_id: { kind, digest } };
}

export async function resolveModelObservation(
  { preset, settings, signal, context }: {
    preset: ServingPreset; settings: ServingSettings; signal: AbortSignal; context?: OperationMetadata | undefined;
  },
  readHead: HeadRequest = requestModelHead,
): Promise<ModelObservation> {
  const { metadata_timeout_ms: timeout, metadata_max_header_bytes: maxHeaderBytes } = settings.assets;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
  return recordServingAssets({ step: "observe", signal, context, async execute() {
    const files = [];
    for (const source of preset.files) {
      let reply: HeadReply;
      try {
        deadline.throwIfAborted();
        reply = await readHead(modelAssetUrl(source, settings), maxHeaderBytes, deadline);
        deadline.throwIfAborted();
      } catch {
        signal.throwIfAborted();
        throw new Error(`Could not read model source metadata for ${source.file}`);
      }
      files.push(observeFile(source, reply, maxHeaderBytes));
    }
    const observation = ModelObservationSchema.safeParse({
      version: LLAMA_SERVING_CONTRACT_VERSION, models_file: preset.models_file,
      preset_sha256: preset.preset_sha256, model_id: preset.entry.id, files,
    });
    if (!observation.success) throw new Error("Model sources did not supply complete, consistent byte metadata");
    return observation.data;
  } });
}

export function requireMatchingModelObservation(preset: ServingPreset, value: ModelObservation): ModelObservation {
  const observation = ModelObservationSchema.parse(value);
  if (observation.models_file !== preset.models_file || observation.preset_sha256 !== preset.preset_sha256
    || observation.model_id !== preset.entry.id || observation.files.length !== preset.files.length
    || observation.files.some((file, i) => file.repo !== preset.files[i]?.repo || file.file !== preset.files[i]?.file)) {
    throw new Error("Model observation does not match the ordered sources of the selected preset");
  }
  return observation;
}

export function bindObservationToPreset(preset: ServingPreset, value: ModelObservation): ModelObservation {
  const observation = ModelObservationSchema.parse(value);
  return requireMatchingModelObservation(preset, {
    ...observation, model_id: preset.entry.id, models_file: preset.models_file, preset_sha256: preset.preset_sha256,
  });
}
