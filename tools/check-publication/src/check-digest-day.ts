/** Can one named committed day and its actual served projection be published? */
import { closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { z } from "zod";
import { ModelGuardrailsCanariesConfigSchema } from "@idhazh/model-guardrails/canaries";
import { ALARM_CANARIES_FILE, MODEL_SELECTION_CANARIES_FILE } from "@idhazh/model-guardrails/config-paths";
import { ModelSelectionCanariesSchema } from "@idhazh/model-guardrails/model-selection";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { DigestViewSchema } from "../../../packages/common-contracts/src/schemas/digest-view.schema";
import { ConsoleBandSchema } from "../../../packages/common-contracts/src/schemas/console-band.schema";
import { firstPictureDayKept } from "../../../packages/common-contracts/src/declare-picture-window";
import { runDigestProjector } from "./run-digest-projector";

const ITEM_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$/;

export type DigestDayCheckResult =
  | { status: "valid"; faults: [] }
  | { status: "invalid" | "misconfigured"; faults: string[] };

export interface DigestDayCheckOptions {
  repositoryRoot: string;
  configRoot?: string;
  digestRoot: string;
  date: string;
  // The UTC day the retention window is counted back from; the current day when left out.
  today?: string;
  maxFileBytes: number;
  control: { deadline: number; signal?: AbortSignal };
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function dayParts(date: string): string[] | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date
    ? null : date.split("-");
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function issues(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
}

function parseUtf8Json(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
}

function readCanaries(configRoot: string): Set<string> {
  const sets = [
    [ALARM_CANARIES_FILE, ModelGuardrailsCanariesConfigSchema],
    [MODEL_SELECTION_CANARIES_FILE, ModelSelectionCanariesSchema],
  ] as const;
  return new Set(sets.flatMap(([file, schema]) => {
    const path = join(configRoot, file);
    return isFile(path) ? schema.parse(parseUtf8Json(readFileSync(path))).canaries.map((entry) => entry.id) : [];
  }));
}

function readNamedPayload(path: string, limit: number): Buffer {
  const file = openSync(path, "r");
  try {
    const info = fstatSync(file);
    if (!info.isFile() || !Number.isSafeInteger(info.size) || info.size > limit) {
      throw new Error("Named payload is not a regular file within the configured byte limit");
    }
    const bytes = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(file, bytes, length, bytes.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length !== info.size) throw new Error("Named payload size changed while reading");
    return bytes.subarray(0, length);
  } finally {
    closeSync(file);
  }
}

// A picture older than the day's own retention window may be gone: the cleanup deletes it once no publication names it.
function checkPictures(publicRoot: string, parts: string[], items: Record<string, unknown>[], keptFrom: string | null): string[] {
  const dayDirectory = join(publicRoot, "digest", ...parts);
  const mayBeGone = keptFrom !== null && parts.join("-") < keptFrom;
  const declarations = items.flatMap((item) => {
    const visual = asObject(item.visual);
    return typeof visual?.data_path === "string" ? [visual.data_path] : [];
  });
  const faults: string[] = [];
  const declared = new Set<string>();
  const duplicates = new Set<string>();
  for (const name of declarations) {
    if (declared.has(name)) duplicates.add(name);
    declared.add(name);
    const path = resolve(publicRoot, ...name.split("/"));
    const fromRoot = relative(publicRoot, path);
    if (name.includes("\\") || fromRoot === ".." || fromRoot.startsWith(`..${sep}`) ||
        fromRoot === "" || (!mayBeGone && !isFile(path))) {
      faults.push(`names a picture file that is not there: ${name}`);
    }
  }
  if (duplicates.size) faults.push(`names one picture on two stories: ${[...duplicates].sort().join(", ")}`);
  const prefix = ["digest", ...parts].join("/");
  const orphans = isDirectory(dayDirectory)
    ? readdirSync(dayDirectory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json") && ITEM_ID.test(entry.name.slice(0, -5)))
      .map((entry) => `${prefix}/${entry.name}`).filter((name) => !declared.has(name)).sort()
    : [];
  if (orphans.length) faults.push(`carries picture files no story names: ${orphans.join(", ")}`);
  return faults;
}

export async function checkDigestDay(options: DigestDayCheckOptions): Promise<DigestDayCheckResult> {
  const { deadline, signal } = options.control;
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(options.maxFileBytes) || options.maxFileBytes <= 0 || !Number.isFinite(deadline)) {
    return { status: "misconfigured", faults: ["Named-day validation needs a file limit and candidate deadline"] };
  }
  if (deadline <= performance.now()) return { status: "misconfigured", faults: ["Publication deadline exhausted"] };
  const parts = dayParts(options.date);
  if (!parts) return { status: "misconfigured", faults: ["A valid named UTC day is required"] };
  const repositoryRoot = resolve(options.repositoryRoot);
  const digestRoot = resolve(options.digestRoot);
  const publicRoot = dirname(digestRoot);
  const path = join(digestRoot, ...parts, "digest.json");
  const bandPath = join(publicRoot, "console", "band.json");
  const projector = join(repositoryRoot, "frontend", "scripts", "stage-publication.mjs");
  const faults: string[] = [];

  let canaryIds: Set<string>;
  try {
    canaryIds = readCanaries(options.configRoot ?? join(repositoryRoot, "config"));
    if (!isFile(projector)) throw new Error("frontend staging projector is missing");
  } catch (error) {
    return { status: "misconfigured", faults: [`Publication check configuration: ${String(error)}`] };
  }

  let bytes: Buffer;
  try {
    bytes = readNamedPayload(path, options.maxFileBytes);
  } catch (error) {
    return { status: "invalid", faults: [`${options.date} cannot be read: ${String(error)}`] };
  }
  let raw: unknown;
  try {
    raw = parseUtf8Json(bytes);
  } catch {
    return { status: "invalid", faults: [`${options.date} is not JSON encoded as UTF-8`] };
  }
  const object = asObject(raw);
  if (!object) return { status: "invalid", faults: [`${options.date} is not a day object`] };
  const day = DigestDaySchema.safeParse(raw);
  if (!day.success) faults.push(`${options.date} fails digest-day.schema.json: ${issues(day.error)}`);

  signal?.throwIfAborted();
  const timeoutMs = Math.ceil(deadline - performance.now());
  if (timeoutMs <= 0) return { status: "misconfigured", faults: ["Publication deadline exhausted"] };
  let projected: Awaited<ReturnType<typeof runDigestProjector>>;
  try {
    projected = await runDigestProjector({
      projector, frontendRoot: join(repositoryRoot, "frontend"), bytes,
      maxBytes: options.maxFileBytes, timeoutMs,
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof Error && "code" in error && error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
      return { status: "invalid", faults: [...faults, `${options.date} staging projection exceeds its byte limit`] };
    }
    return { status: "misconfigured", faults: [deadline <= performance.now()
      ? "Staging projector exceeded the publication deadline" : "Cannot run staging projector"] };
  }
  signal?.throwIfAborted();
  if (deadline <= performance.now()) return { status: "misconfigured", faults: ["Publication deadline exhausted"] };
  if (projected.exitCode !== 0) {
    faults.push(`${options.date} cannot be projected for serving: staging exited ${projected.exitCode}`);
  } else {
    try {
      const view = DigestViewSchema.safeParse(parseUtf8Json(projected.stdout));
      if (!view.success) faults.push(`${options.date} fails digest-view.schema.json: ${issues(view.error)}`);
      else if (asObject(view.data)?.sections == null) faults.push(`${options.date} served day has no sections`);
    } catch {
      faults.push(`${options.date} staging projector did not produce JSON`);
    }
  }

  if (day.success) {
    const data = asObject(day.data);
    const items = Array.isArray(data?.items) ? data.items.map(asObject).filter((item): item is Record<string, unknown> => item !== null) : [];
    if (data?.date !== options.date) faults.push(`${options.date} contains a different day`);
    if (data?.items_planned && items.length === 0 && !data.items_failed) {
      faults.push(`${options.date} planned stories and accounts for none of them`);
    }
    for (const item of items) {
      if (typeof item.item_id === "string" && canaryIds.has(item.item_id)) {
        faults.push(`${options.date} published quarantined canary item_id ${item.item_id}`);
      }
    }
    try {
      const keptFrom = firstPictureDayKept(day.data.retention_window_months, options.today ?? new Date().toISOString().slice(0, 10));
      faults.push(...checkPictures(publicRoot, parts, items, keptFrom).map((fault) => `${options.date} ${fault}`));
    } catch (error) {
      faults.push(`${options.date} cannot inspect pictures: ${String(error)}`);
    }
  }

  try {
    if (isFile(bandPath)) {
      let rawBand: unknown;
      try {
        rawBand = parseUtf8Json(readNamedPayload(bandPath, options.maxFileBytes));
      } catch (error) {
        faults.push(`console/band.json: ${String(error)}`);
      }
      if (rawBand !== undefined) {
        const band = ConsoleBandSchema.safeParse(rawBand);
        if (!band.success) faults.push(`console/band.json: ${issues(band.error)}`);
      }
    } else if (isDirectory(dirname(bandPath))) {
      faults.push("console/band.json is missing");
    }
  } catch (error) {
    return { status: "misconfigured", faults: [`Cannot run console band check: ${String(error)}`] };
  }
  signal?.throwIfAborted();
  if (deadline <= performance.now()) return { status: "misconfigured", faults: ["Publication deadline exhausted"] };
  return faults.length ? { status: "invalid", faults } : { status: "valid", faults: [] };
}
