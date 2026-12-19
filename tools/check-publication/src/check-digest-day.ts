/** Can one named committed day and its actual served projection be published? */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import type { z } from "zod";
import { ModelGuardrailsCanariesConfigSchema } from "@idhazh/model-guardrails/canaries";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { DigestViewSchema } from "../../../packages/common-contracts/src/schemas/digest-view.schema";
import { ConsoleBandSchema } from "../../../packages/common-contracts/src/schemas/console-band.schema";

const ITEM_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$/;

export type DigestDayCheckResult =
  | { status: "valid"; faults: [] }
  | { status: "invalid" | "misconfigured"; faults: string[] };

export interface DigestDayCheckOptions {
  repositoryRoot: string;
  digestRoot: string;
  date: string;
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

function readCanaries(repositoryRoot: string): Set<string> {
  const path = join(repositoryRoot, "config", "model-guardrails-canaries.json");
  if (!isFile(path)) return new Set();
  const config = ModelGuardrailsCanariesConfigSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  return new Set(config.canaries.map((entry) => entry.id));
}

function checkPictures(publicRoot: string, parts: string[], items: Record<string, unknown>[]): string[] {
  const dayDirectory = join(publicRoot, "digest", ...parts);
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
        fromRoot === "" || !isFile(path)) {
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

export function checkDigestDay(options: DigestDayCheckOptions): DigestDayCheckResult {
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
    canaryIds = readCanaries(repositoryRoot);
    if (!isFile(projector)) throw new Error("frontend staging projector is missing");
  } catch (error) {
    return { status: "misconfigured", faults: [`Publication check configuration: ${String(error)}`] };
  }

  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    return { status: "invalid", faults: [`${options.date} cannot be read: ${String(error)}`] };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(bytes.toString("utf8"));
  } catch {
    return { status: "invalid", faults: [`${options.date} is not JSON`] };
  }
  const object = asObject(raw);
  if (!object) return { status: "invalid", faults: [`${options.date} is not a day object`] };
  const day = DigestDaySchema.safeParse(raw);
  if (!day.success) faults.push(`${options.date} fails digest-day.schema.json: ${issues(day.error)}`);

  const projected = spawnSync("bun", ["run", "--no-install", projector, "--project-day"], {
    cwd: join(repositoryRoot, "frontend"), input: bytes, maxBuffer: Infinity,
  });
  if (projected.error) {
    return { status: "misconfigured", faults: [`Cannot run staging projector: ${projected.error.message}`] };
  }
  if (projected.signal) {
    return { status: "misconfigured", faults: [`Staging projector terminated by ${projected.signal}`] };
  }
  if (projected.status !== 0) {
    faults.push(`${options.date} cannot be projected for serving: staging exited ${projected.status}`);
  } else {
    try {
      const view = DigestViewSchema.safeParse(JSON.parse(projected.stdout.toString("utf8")));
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
      faults.push(...checkPictures(publicRoot, parts, items).map((fault) => `${options.date} ${fault}`));
    } catch (error) {
      faults.push(`${options.date} cannot inspect pictures: ${String(error)}`);
    }
  }

  try {
    if (isFile(bandPath)) {
      let rawBand: unknown;
      try {
        rawBand = JSON.parse(readFileSync(bandPath, "utf8"));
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
  return faults.length ? { status: "invalid", faults } : { status: "valid", faults: [] };
}
