/** How are saved native files delivered as standalone artifacts and a bounded step summary? */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { type ClassificationReport, renderClassifications } from "./render-classifications";
import { composeReport, renderGlinerResults, renderSpacyResults } from "./render-report";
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
  readonly combined: string;
  readonly spacy: string;
  readonly gliner: string;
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
  provider: string,
  error: string | null = null,
  options?: { settings?: boolean },
): NativeFiles {
  const includeSettings = options?.settings ?? true;
  const payloads: Record<string, Record<string, unknown> | null> = {};
  const errors = error !== null ? [error] : [];
  const names = [
    "request.json",
    "response.json",
    ...(includeSettings ? ["settings.json"] : []),
  ] as const;

  for (const name of names) {
    const filePath = join(directory, provider, name);
    if (!existsSync(filePath)) {
      payloads[name] = null;
      continue;
    }
    try {
      payloads[name] = readObject(JSON.parse(readFileSync(filePath, "utf8")));
    } catch {
      payloads[name] = null;
      errors.push(`The saved ${provider} ${name} could not be read as native JSON.`);
    }
  }
  return {
    request: payloads["request.json"] ?? null,
    response: payloads["response.json"] ?? null,
    settings: payloads["settings.json"] ?? null,
    error: errors.length > 0 ? errors.join(" ") : null,
  };
}

function isProviderFailed(files: NativeFiles, spacy = false): boolean {
  const response = files.response ?? null;
  return Boolean(
    (files.error !== undefined && files.error !== null && files.error.length > 0)
    || response === null
    || Object.hasOwn(response, "error")
    || (spacy && response.status !== "complete"),
  );
}

function providerSection(
  source: string,
  files: NativeFiles,
  options: {
    spacy: boolean;
    repository: string | null;
    classification?: ClassificationReport | null;
  },
): string {
  const error = files.error ?? null;
  const response = error !== null ? null : (files.response ?? null);
  if (options.spacy) {
    return renderSpacyResults(source, response, {
      spacyError: error,
      spacyRequest: files.request ?? null,
      spacySettings: files.settings ?? null,
      repository: options.repository,
    });
  }
  return renderGlinerResults(source, response, {
    glinerError: error,
    glinerRequest: files.request ?? null,
    glinerSettings: files.settings ?? null,
    classification: options.classification ?? null,
    repository: options.repository,
  });
}

function safeSection(
  source: string,
  files: NativeFiles,
  options: {
    spacy: boolean;
    repository: string | null;
    classification?: ClassificationReport | null;
  },
): [string, boolean] {
  try {
    return [providerSection(source, files, options), false];
  } catch {
    // Fall through to safe unavailable fallback rendering.
  }
  const provider = options.spacy ? "spaCy" : "GLiNER";
  const fallbackError = `The saved ${provider} evidence is invalid; inspect its native files.`;
  try {
    return [
      providerSection(
        source,
        { request: files.request ?? null, settings: files.settings ?? null, error: fallbackError },
        options,
      ),
      true,
    ];
  } catch {
    return [providerSection(source, { error: fallbackError }, options), true];
  }
}

function safeClassifications(
  source: string,
  files: NativeFiles | null,
): [ClassificationReport | null, boolean] {
  if (files === null) {
    return [null, false];
  }
  const error = files.error ?? null;
  const response = error !== null ? null : (files.response ?? null);
  try {
    return [
      renderClassifications(source, response, {
        request: files.request ?? null,
        error,
      }),
      false,
    ];
  } catch {
    // Fall through to safe classification fallback rendering.
  }
  const fallbackError = "The saved classification evidence is invalid; inspect its native files.";
  try {
    return [
      renderClassifications(source, null, {
        request: files.request ?? null,
        error: fallbackError,
      }),
      true,
    ];
  } catch {
    return [renderClassifications(source, null, { error: fallbackError }), true];
  }
}

export interface RenderSavedReportsOptions {
  readonly classification?: NativeFiles | null;
  readonly processError?: string | null;
  readonly repository?: string | null;
}

export function renderSavedReports(
  source: string,
  spacy: NativeFiles,
  gliner: NativeFiles,
  options?: RenderSavedReportsOptions,
): Reports {
  readText(source);
  const classification = options?.classification ?? null;
  const processError = options?.processError ?? null;
  const repository = options?.repository ?? null;

  const [classificationSection, invalidClassification] = safeClassifications(
    source,
    classification,
  );
  const [spacySection, invalidSpacy] = safeSection(source, spacy, {
    spacy: true,
    repository,
  });
  const [glinerSection, invalidGliner] = safeSection(source, gliner, {
    spacy: false,
    repository,
    classification: classificationSection,
  });

  const failed =
    isProviderFailed(spacy, true)
    || isProviderFailed(gliner, false)
    || invalidSpacy
    || invalidGliner
    || invalidClassification
    || (classification !== null && isProviderFailed(classification, false))
    || processError !== null;

  const footer = processError !== null ? `\n**Process error:** ${renderCell(processError)}\n` : "";
  return {
    combined: composeReport(source, spacySection, glinerSection) + footer,
    spacy: composeReport(source, spacySection) + footer,
    gliner: composeReport(source, glinerSection) + footer,
    failed,
  };
}

export interface ReadSavedReportsOptions {
  readonly spacyError?: string | null;
  readonly glinerError?: string | null;
  readonly classificationError?: string | null;
  readonly processError?: string | null;
  readonly repository?: string | null;
}

export function readSavedReports(
  directory: string,
  source: string | null = null,
  options?: ReadSavedReportsOptions,
): Reports {
  const spacy = readNativeFiles(directory, "spacy", options?.spacyError ?? null);
  const gliner = readNativeFiles(directory, "gliner", options?.glinerError ?? null);
  const classification = readNativeFiles(
    join(directory, "gliner"),
    "classification",
    options?.classificationError ?? null,
    { settings: false },
  );
  const hasClassification =
    classification.request !== null
    || classification.response !== null
    || classification.error !== null;

  let resolvedSource = source;
  if (resolvedSource === null) {
    const savedRequest = [spacy.request, gliner.request, classification.request].find(
      item => item !== null && item !== undefined,
    );
    if (savedRequest === undefined || savedRequest === null) {
      throw new Error("Source text is unavailable because no native request was saved.");
    }
    resolvedSource = readText(savedRequest.text, { nonblank: true });
  }
  const repository = options?.repository !== undefined ? options.repository : readRepository();
  return renderSavedReports(resolvedSource, spacy, gliner, {
    classification: hasClassification ? classification : null,
    processError: options?.processError ?? null,
    repository,
  });
}

export function selectSummary(
  combined: string,
  artifactNames: readonly [string, string],
): [string, boolean] {
  if (Buffer.byteLength(combined, "utf8") <= SUMMARY_MAX_BYTES) {
    return [combined, false];
  }
  const spacy = renderCell(artifactNames[0]);
  const gliner = renderCell(artifactNames[1]);
  return [
    "**The combined report exceeds GitHub's 1 MiB per-step summary limit.**\n\n"
      + `Download \`report.md\` from the <code>${spacy}</code> artifact for the complete `
      + `spaCy report and from the <code>${gliner}</code> artifact for the complete `
      + "GLiNER report. Each report contains the source and its full provider section; "
      + "neither report is truncated.\n",
    true,
  ];
}

export function writeProviderReports(directory: string, reports: Reports): boolean {
  let failed = false;
  for (const [provider, content] of [
    ["spacy", reports.spacy],
    ["gliner", reports.gliner],
  ] as const) {
    try {
      writeAtomic(join(directory, provider, "report.md"), utf8Encoder.encode(content));
    } catch {
      writeLogLine(`The ${provider} report could not be written.`);
      failed = true;
    }
  }
  return failed;
}

export function deliverReports(
  directory: string,
  summaryPath: string,
  source: string,
  artifactNames: readonly [string, string],
  options?: ReadSavedReportsOptions,
): boolean {
  const reports = readSavedReports(directory, source, options);
  const writeFailed = writeProviderReports(directory, reports);
  let [content, oversized] = selectSummary(reports.combined, artifactNames);
  if (writeFailed) {
    content += "\n**Artifact error:** A provider report could not be written; inspect the logs.\n";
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
  const writeFailed = writeProviderReports(directory, reports);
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
