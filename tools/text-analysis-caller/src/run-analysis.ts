/** How does a manual workflow supervise spaCy, collect results, and publish a report? */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import {
  type ProviderEventCapture,
  createSpacyEventCapture,
} from "./capture-events";
import type { ByteConsoleSink } from "./capture-stream";
import {
  collectSpacy,
  type Outcome,
  saveSpacySettings,
} from "./collect-results";
import { readDispatchInputs } from "./contracts/dispatch-inputs.schema";
import {
  EXIT_GRACE_MS,
  type ProviderCommandSpec,
  type SupervisedProcess,
  resolveUvPythonCommand,
  startProviderProcess,
  stopProviderProcess,
  waitForSpacyHealth,
} from "./supervise-apis";
import { deliverReports } from "./write-reports";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

export interface RunAnalysisOptions {
  readonly root?: string;
  readonly event: unknown;
  readonly environment: Record<string, string | undefined>;
  readonly spacyCommand?: ProviderCommandSpec;
  readonly consoleSink?: ByteConsoleSink;
  readonly repository?: string | null;
}

function requireEnv(environment: Record<string, string | undefined>, key: string): string {
  const value = environment[key];
  if (value === undefined || value.length === 0) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

export async function runAnalysisWorkflow(options: RunAnalysisOptions): Promise<number> {
  const root = options.root ?? DEFAULT_ROOT;
  const inputs = readDispatchInputs(options.event, options.environment);
  const outputDirectory = requireEnv(options.environment, "TEXT_ANALYSIS_OUTPUT_DIRECTORY");
  const summaryPath = requireEnv(options.environment, "GITHUB_STEP_SUMMARY");
  const artifactName = requireEnv(options.environment, "TEXT_ANALYSIS_SPACY_ARTIFACT");

  let spacyOutcome: Outcome = { error: "The spaCy API did not become ready." };
  const processErrors: string[] = [];

  let saved: ReturnType<typeof saveSpacySettings> | null = null;
  let spacyProcess: SupervisedProcess | null = null;
  let spacyCapture: ProviderEventCapture | null = null;

  try {
    saved = saveSpacySettings(root, outputDirectory);

    try {
      spacyCapture = createSpacyEventCapture(outputDirectory, options.consoleSink);
      const spacySpec = options.spacyCommand
        ?? resolveUvPythonCommand(root, "services/text_analysis/spacy", "text_analysis");
      spacyProcess = startProviderProcess("spaCy", spacySpec);
      spacyCapture.start(spacyProcess.stderr);
    } catch {
      processErrors.push("The spaCy API process could not be started.");
    }

    const spacyHealth = spacyProcess !== null
      ? await waitForSpacyHealth(spacyProcess, saved.listener)
      : null;
    if (spacyHealth !== null) {
      const spacyBaseUrl = `http://${saved.listener.host}:${saved.listener.port}`;
      spacyOutcome = await collectSpacy(spacyBaseUrl, inputs, spacyHealth, outputDirectory);
    }
  } catch {
    processErrors.push("The API configuration, process or native artifacts could not be prepared.");
  } finally {
    if (saved !== null) {
      const activeStops: Promise<void>[] = [];
      if (spacyProcess !== null) {
        activeStops.push(stopProviderProcess(spacyProcess, saved.listener));
      }
      const stopOutcomes = await Promise.allSettled(activeStops);
      for (const stopResult of stopOutcomes) {
        if (stopResult.status === "rejected") {
          processErrors.push(
            stopResult.reason instanceof Error
              ? stopResult.reason.message
              : "An API process did not shut down cleanly.",
          );
        }
      }
    }
    const captureError = spacyCapture !== null
      ? await spacyCapture.finish(EXIT_GRACE_MS)
      : null;
    if (captureError !== null) {
      processErrors.push(captureError);
    }
  }

  const deliveryFailed = deliverReports(outputDirectory, summaryPath, inputs.text, artifactName, {
    spacyError: spacyOutcome.error ?? null,
    processError: processErrors.length > 0 ? processErrors.join(" ") : null,
    ...(options.repository !== undefined ? { repository: options.repository } : {}),
  });
  return Number(deliveryFailed || Boolean(spacyOutcome.incomplete));
}

if (import.meta.main) {
  (async () => {
    try {
      const event: unknown = JSON.parse(readFileSync(0, "utf8"));
      const code = await runAnalysisWorkflow({ event, environment: process.env });
      process.exit(code);
    } catch {
      writeLogLine("Text-analysis reporting failed; inspect the run configuration.");
      process.exit(1);
    }
  })();
}
