/** How are saved spaCy files delivered as one artifact and a bounded step summary? */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { composeReport, renderSpacyResults } from "./render-report";
import { readObject, readText, renderCell } from "./render-tables";
import { writeAtomic } from "./write-atomic";

// GitHub rejects a step summary larger than one MiB.
export const SUMMARY_MAX_BYTES = 1_048_576;

const utf8Encoder = new TextEncoder();

export interface NativeFiles {
  readonly request?: Record<string, unknown> | null;
  readonly response?: Record<string, unknown> | null;
  readonly settings?: Record<string, unknown> | null;
  readonly error?: string | null;
}

export interface Reports {
  readonly report: string;
  readonly failed: boolean;
}

function repoRootFromModule(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
}

export function readRepository(root = repoRootFromModule()): string {
  const fromEnv = process.env.GITHUB_REPOSITORY;
  if (fromEnv !== undefined) {
    return fromEnv;
  }
  let remote: string;
  try {
    remote = execFileSync("git", ["-C", root, "remote", "get-url", "origin"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    throw new Error("The report repository could not be read from the checkout.");
  }
  const normalized = remote.includes("://") ? remote : `ssh://${remote.replace(":", "/")}`;
  const parsed = new URL(normalized);
  return parsed.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
}

export function readNativeFiles(
  directory: string,
  error: string | null = null,
): NativeFiles {
  const payloads: Record<string, Record<string, unknown> | null> = {};
  const errors = error !== null ? [error] : [];
  const names = ["request.json", "response.json", "settings.json"] as const;

  for (const name of names) {
    const filePath = join(directory, "spacy", name);
    if (!existsSync(filePath)) {
      payloads[name] = null;
      continue;
    }
    try {
      payloads[name] = readObject(JSON.parse(readFileSync(filePath, "utf8")));
    } catch {
      payloads[name] = null;
      errors.push(`The saved spaCy ${name} could not be read as native JSON.`);
    }
  }
  return {
    request: payloads["request.json"] ?? null,
    response: payloads["response.json"] ?? null,
    settings: payloads["settings.json"] ?? null,
    error: errors.length > 0 ? errors.join(" ") : null,
  };
}

function isProviderFailed(files: NativeFiles): boolean {
  const response = files.response ?? null;
  return Boolean(
    (files.error !== undefined && files.error !== null && files.error.length > 0)
    || response === null
    || Object.hasOwn(response, "error")
    || response.status !== "complete",
  );
}

function providerSection(
  source: string,
  files: NativeFiles,
  repository: string | null,
): string {
  const error = files.error ?? null;
  const response = error !== null ? null : (files.response ?? null);
  return renderSpacyResults(source, response, {
    spacyError: error,
    spacyRequest: files.request ?? null,
    spacySettings: files.settings ?? null,
    repository,
  });
}

function safeSection(
  source: string,
  files: NativeFiles,
  repository: string | null,
): [string, boolean] {
  try {
    return [providerSection(source, files, repository), false];
  } catch {
    // Fall through to safe unavailable fallback rendering.
  }
  const fallbackError = "The saved spaCy evidence is invalid; inspect its native files.";
  try {
    return [
      providerSection(
        source,
        { request: files.request ?? null, settings: files.settings ?? null, error: fallbackError },
        repository,
      ),
      true,
    ];
  } catch {
    return [providerSection(source, { error: fallbackError }, repository), true];
  }
}

export interface RenderSavedReportsOptions {
  readonly processError?: string | null;
  readonly repository?: string | null;
}

export function renderSavedReports(
  source: string,
  spacy: NativeFiles,
  options?: RenderSavedReportsOptions,
): Reports {
  readText(source);
  const processError = options?.processError ?? null;
  const repository = options?.repository ?? null;
  const [spacySection, invalidSpacy] = safeSection(source, spacy, repository);
  const failed = isProviderFailed(spacy) || invalidSpacy || processError !== null;
  const footer = processError !== null ? `\n**Process error:** ${renderCell(processError)}\n` : "";
  return {
    report: composeReport(source, spacySection) + footer,
    failed,
  };
}

export interface ReadSavedReportsOptions {
  readonly spacyError?: string | null;
  readonly processError?: string | null;
  readonly repository?: string | null;
}

export function readSavedReports(
  directory: string,
  source: string | null = null,
  options?: ReadSavedReportsOptions,
): Reports {
  const spacy = readNativeFiles(directory, options?.spacyError ?? null);
  let resolvedSource = source;
  if (resolvedSource === null) {
    if (spacy.request === null || spacy.request === undefined) {
      throw new Error("Source text is unavailable because no spaCy request was saved.");
    }
    resolvedSource = readText(spacy.request.text, { nonblank: true });
  }
  const repository = options?.repository !== undefined ? options.repository : readRepository();
  return renderSavedReports(resolvedSource, spacy, {
    processError: options?.processError ?? null,
    repository,
  });
}

export function selectSummary(
  report: string,
  artifactName: string,
): [string, boolean] {
  if (Buffer.byteLength(report, "utf8") <= SUMMARY_MAX_BYTES) {
    return [report, false];
  }
  const artifact = renderCell(artifactName);
  return [
    "**The spaCy report exceeds GitHub's 1 MiB per-step summary limit.**\n\n"
      + `Download the complete \`report.md\` from the <code>${artifact}</code> artifact; `
      + "the saved report is not truncated.\n",
    true,
  ];
}

export function writeReport(directory: string, reports: Reports): boolean {
  try {
    writeAtomic(
      join(directory, "spacy", "report.md"),
      utf8Encoder.encode(reports.report),
    );
    return false;
  } catch {
    writeLogLine("The spaCy report could not be written.");
    return true;
  }
}

export function deliverReports(
  directory: string,
  summaryPath: string,
  source: string,
  artifactName: string,
  options?: ReadSavedReportsOptions,
): boolean {
  const reports = readSavedReports(directory, source, options);
  const writeFailed = writeReport(directory, reports);
  let [content, oversized] = selectSummary(reports.report, artifactName);
  if (writeFailed) {
    content += "\n**Artifact error:** The spaCy report could not be written; inspect the logs.\n";
  }
  appendFileSync(summaryPath, content, { encoding: "utf8" });
  return reports.failed || writeFailed || oversized;
}

function runCli(): number {
  const directory = process.argv[2];
  if (directory === undefined || directory.trim().length === 0) {
    throw new Error("Missing results directory argument.");
  }
  const reports = readSavedReports(directory);
  const writeFailed = writeReport(directory, reports);
  return Number(reports.failed || writeFailed);
}

if (import.meta.main) {
  try {
    process.exit(runCli());
  } catch {
    writeLogLine("Report regeneration failed; inspect the saved native files.");
    process.exit(1);
  }
}
