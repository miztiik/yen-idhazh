/** How does a manual workflow run supervise both APIs, collect results, and publish reports? */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import {
  type ProviderEventCapture,
  createGlinerEventCapture,
  createSpacyEventCapture,
} from "./capture-events";
import type { ByteConsoleSink } from "./capture-stream";
import { collectClassifications } from "./collect-classifications";
import { type Outcome, collectGlinerOperations } from "./collect-operations";
import {
  type SavedProviderSettings,
  collectGliner,
  collectSpacy,
  glinerLabels,
  saveProviderSettings,
} from "./collect-results";
import { loadCallerSettings } from "./contracts/caller-settings.schema";
import { readDispatchInputs } from "./contracts/dispatch-inputs.schema";
import {
  EXIT_GRACE_MS,
  type ProviderCommandSpec,
  type SupervisedProcess,
  requireDistinctListeners,
  resolveUvPythonCommand,
  startProviderProcess,
  stopProviderProcess,
  waitForGlinerHealth,
  waitForSpacyHealth,
} from "./supervise-apis";
import { deliverReports } from "./write-reports";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

export interface RunAnalysisOptions {
  readonly root?: string;
  readonly event: unknown;
  readonly environment: Record<string, string | undefined>;
  readonly spacyCommand?: ProviderCommandSpec;
  readonly glinerCommand?: ProviderCommandSpec;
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
  const artifactNames: [string, string] = [
    requireEnv(options.environment, "TEXT_ANALYSIS_SPACY_ARTIFACT"),
    requireEnv(options.environment, "TEXT_ANALYSIS_GLINER_ARTIFACT"),
  ];

  let spacyOutcome: Outcome = { error: "The spaCy API did not become ready." };
  let glinerOutcome: Outcome = { error: "The GLiNER API did not become ready." };
  let classificationOutcome: Outcome = {
    error: "The GLiNER API did not become ready for classification.",
  };
  const processErrors: string[] = [];

  let saved: SavedProviderSettings | null = null;
  let spacyProcess: SupervisedProcess | null = null;
  let glinerProcess: SupervisedProcess | null = null;
  let spacyCapture: ProviderEventCapture | null = null;
  let glinerCapture: ProviderEventCapture | null = null;

  try {
    saved = saveProviderSettings(root, outputDirectory);
    requireDistinctListeners(saved.spacy.listener, saved.gliner.listener);

    try {
      spacyCapture = createSpacyEventCapture(outputDirectory, options.consoleSink);
      const spacySpec = options.spacyCommand
        ?? resolveUvPythonCommand(root, "services/text_analysis/spacy", "text_analysis");
      spacyProcess = startProviderProcess("spaCy", spacySpec);
      spacyCapture.start(spacyProcess.stderr);
    } catch {
      processErrors.push("The spaCy API process could not be started.");
    }

    try {
      glinerCapture = createGlinerEventCapture(outputDirectory, options.consoleSink);
      const glinerSpec = options.glinerCommand
        ?? resolveUvPythonCommand(root, "services/text_analysis/gliner", "gliner_api");
      glinerProcess = startProviderProcess("GLiNER", glinerSpec);
      glinerCapture.start(glinerProcess.stderr);
    } catch {
      processErrors.push("The GLiNER API process could not be started.");
    }

    const [spacyHealth, glinerHealth] = await Promise.all([
      spacyProcess !== null
        ? waitForSpacyHealth(spacyProcess, saved.spacy.listener)
        : Promise.resolve(null),
      glinerProcess !== null
        ? waitForGlinerHealth(glinerProcess, saved.gliner.listener)
        : Promise.resolve(null),
    ]);

    const spacyBaseUrl = `http://${saved.spacy.listener.host}:${saved.spacy.listener.port}`;
    const glinerBaseUrl = `http://${saved.gliner.listener.host}:${saved.gliner.listener.port}`;

    const spacyTask = spacyHealth !== null
      ? collectSpacy(spacyBaseUrl, inputs, spacyHealth, outputDirectory)
      : Promise.resolve(spacyOutcome);

    const glinerTask = (async (): Promise<[Outcome, Outcome]> => {
      if (glinerHealth === null || saved === null) {
        return [glinerOutcome, classificationOutcome];
      }
      let callerSettings: ReturnType<typeof loadCallerSettings>;
      try {
        callerSettings = loadCallerSettings(root, glinerLabels(saved.spacy));
      } catch {
        const invalid = { error: "The GLiNER caller configuration is invalid." };
        return [invalid, invalid];
      }
      return collectGlinerOperations(
        collectGliner(glinerBaseUrl, inputs, callerSettings, outputDirectory),
        collectClassifications(
          glinerBaseUrl,
          inputs,
          root,
          outputDirectory,
          callerSettings,
        ),
      );
    })();

    const [resolvedSpacy, [resolvedGliner, resolvedClassification]] = await Promise.all([
      spacyTask,
      glinerTask,
    ]);
    spacyOutcome = resolvedSpacy;
    glinerOutcome = resolvedGliner;
    classificationOutcome = resolvedClassification;
  } catch {
    processErrors.push("The API configuration, process or native artifacts could not be prepared.");
  } finally {
    if (saved !== null) {
      const activeStops: Promise<void>[] = [];
      if (spacyProcess !== null) {
        activeStops.push(stopProviderProcess(spacyProcess, saved.spacy.listener));
      }
      if (glinerProcess !== null) {
        activeStops.push(stopProviderProcess(glinerProcess, saved.gliner.listener));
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
    const captureFinishes = await Promise.all([
      spacyCapture !== null ? spacyCapture.finish(EXIT_GRACE_MS) : Promise.resolve(null),
      glinerCapture !== null ? glinerCapture.finish(EXIT_GRACE_MS) : Promise.resolve(null),
    ]);
    for (const captureError of captureFinishes) {
      if (captureError !== null) {
        processErrors.push(captureError);
      }
    }
  }

  const deliveryFailed = deliverReports(outputDirectory, summaryPath, inputs.text, artifactNames, {
    spacyError: spacyOutcome.error ?? null,
    glinerError: glinerOutcome.error ?? null,
    classificationError: classificationOutcome.error ?? null,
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
