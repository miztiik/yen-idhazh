/** How are source text, spaCy sections, and GLiNER sections composed into a Markdown report? */
import { projectEntityRequest, projectEntityResult } from "./project-gliner-analysis";
import type { ClassificationReport } from "./render-classifications";
import {
  configuredTypes,
  readSelection,
  renderGlinerConfiguration,
  renderSettingsLink,
  renderSpacyConfiguration,
} from "./render-configuration";
import { type EntityGroup, projectGlinerGroups, renderEntityTables } from "./render-entities";
import { renderFeature, renderMissingFeature } from "./render-features";
import { renderGlinerEvents } from "./render-gliner-events";
import {
  escapeText,
  readList,
  readObject,
  readText,
  renderCell,
  renderError,
} from "./render-tables";

const KNOWN_SPACY_FEATURES = new Set([
  "named_entities",
  "important_terms",
  "entities",
  "sentences",
  "noun_phrases",
  "relations",
  "linguistic_tokens",
  "document_metrics",
]);

function hasError(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object"
    && value !== null
    && !Array.isArray(value)
    && Object.hasOwn(value, "error")
  );
}

export function renderSource(sourceText: string): string {
  const source = escapeText(readText(sourceText))
    .replaceAll("\r\n", "&#13;&#10;<br>")
    .replaceAll("\r", "&#13;<br>")
    .replaceAll("\n", "&#10;<br>");
  return `<details><summary><h2>Source text</h2></summary>\n\n<p>${source}</p>\n\n</details>`;
}

function validateSavedRequest(
  request: Record<string, unknown> | null,
  source: string,
  gliner = false,
): void {
  if (request === null) return;
  const effective = gliner ? projectEntityRequest(request) : request;
  const required = gliner ? ["text", "labels"] : ["text", "language"];
  const allowed = gliner
    ? new Set(["text", "labels"])
    : new Set(["text", "language", "model_profile", "features"]);
  const keys = Object.keys(effective);
  if (
    required.some(key => !Object.hasOwn(effective, key))
    || keys.some(key => !allowed.has(key))
  ) {
    throw new Error("Invalid saved native request fields");
  }
  if (readText(effective.text) !== source) {
    throw new Error("Saved request text differs from the displayed source");
  }
  if (gliner) {
    readSelection(effective.labels);
  } else {
    readText((effective as Record<string, unknown>).language, { nonblank: true });
    if (Object.hasOwn(effective, "model_profile")) {
      readText((effective as Record<string, unknown>).model_profile, { nonblank: true });
    }
    if (Object.hasOwn(effective, "features")) {
      readSelection((effective as Record<string, unknown>).features);
    }
  }
}

function unselectedState(
  name: string,
  names: readonly string[] | null,
  request: Record<string, unknown> | null,
  settings: Record<string, unknown> | null,
): string {
  let selection: readonly string[] | null = names;
  if (selection === null && request !== null) {
    if (Object.hasOwn(request, "features")) {
      selection = readSelection(request.features);
    } else if (settings !== null) {
      const language = readObject(readObject(settings.languages)[readText(request.language)]);
      const defaults = Object.hasOwn(language, "default_features")
        ? language.default_features
        : settings.default_features;
      if (defaults !== undefined && defaults !== null) {
        selection = readSelection(defaults);
      }
    }
  }
  if (selection !== null && !selection.includes(name)) {
    return `Not requested: ${renderCell(name)} was not selected.`;
  }
  return "Failed: no successful feature result is available; see the provider outcome.";
}

export interface RenderSpacyResultsOptions {
  readonly spacyError?: string | null;
  readonly spacyRequest?: Record<string, unknown> | null;
  readonly spacySettings?: Record<string, unknown> | null;
  readonly repository?: string | null;
}

export function renderSpacyResults(
  sourceText: string,
  spacy: Record<string, unknown> | null,
  options?: RenderSpacyResultsOptions,
): string {
  const spacyError = options?.spacyError ?? null;
  const spacyRequest = options?.spacyRequest ?? null;
  const spacySettings = options?.spacySettings ?? null;
  const repository = options?.repository ?? null;

  const source = readText(sourceText);
  validateSavedRequest(spacyRequest, source, false);
  const types = configuredTypes(spacySettings);
  let result: Record<string, unknown> | null = null;
  let names: string[] | null = null;
  const sections: string[] = [];
  let outcome: string;

  if (spacyError !== null) {
    if (spacy !== null) {
      throw new Error("A provider cannot have both a response and a transport error");
    }
    outcome = `Provider error: ${renderCell(readText(spacyError, { nonblank: true }))}`;
  } else if (spacy === null) {
    outcome = "Provider unavailable: no response was provided.";
  } else if (hasError(spacy)) {
    outcome = `Provider error: ${renderError(readObject(spacy, new Set(["error"])).error, { spacy: true })}`;
  } else {
    result = readObject(spacy, new Set(["status", "language", "model", "features"]));
    const language = readText(result.language, { nonblank: true });
    if (language !== "en" && language !== "zh") {
      throw new Error("Invalid spaCy result language");
    }
    const model = readObject(
      result.model,
      new Set(["profile", "package", "model_version", "spacy_version"]),
    );
    for (const value of Object.values(model)) {
      readText(value, { nonblank: true });
    }
    if (model.profile !== "sm" && model.profile !== "md" && model.profile !== "lg") {
      throw new Error("Invalid spaCy model profile");
    }
    const features = readList(result.features);
    if (features.length === 0) {
      throw new Error("spaCy results require selected features");
    }
    names = [];
    const statuses: string[] = [];
    for (const rawFeature of features) {
      const feature = readObject(rawFeature, new Set(["feature", "status", "data", "error"]));
      const name = readText(feature.feature, { nonblank: true });
      if (names.includes(name)) {
        throw new Error("Duplicate spaCy feature");
      }
      names.push(name);
      const status = feature.status;
      if (status === "complete" && feature.error === null) {
        sections.push(renderFeature(name, feature.data, source, types));
      } else if (status === "failed" && feature.data === null) {
        if (!KNOWN_SPACY_FEATURES.has(name)) {
          throw new Error("Unknown spaCy feature");
        }
        const error = renderError(feature.error, { feature: name, spacy: true });
        sections.push(
          name === "named_entities" || name === "important_terms"
            ? renderMissingFeature(name, source, types, `Failed: ${error}`)
            : `### ${renderCell(name)}\n\nFeature error: ${error}`,
        );
      } else {
        throw new Error("Invalid feature outcome");
      }
      statuses.push(String(status));
    }
    const expected = statuses.every(status => status === "complete")
      ? "complete"
      : statuses.every(status => status === "failed") ? "failed" : "partial";
    if (result.status !== expected) {
      throw new Error("spaCy status does not match feature outcomes");
    }
    if (spacyRequest !== null && Object.hasOwn(spacyRequest, "features")) {
      const requested = readSelection(spacyRequest.features);
      if (
        names.length !== requested.length
        || names.some((name, index) => name !== requested[index])
      ) {
        throw new Error("Returned features differ from the saved explicit selection");
      }
    }
    outcome = `Status: ${expected}.`;
  }

  for (const name of ["named_entities", "important_terms"] as const) {
    if (names === null || !names.includes(name)) {
      sections.push(
        renderMissingFeature(
          name,
          source,
          types,
          unselectedState(name, names, spacyRequest, spacySettings),
        ),
      );
    }
  }

  return [
    "## spaCy results",
    outcome,
    renderSettingsLink(repository),
    renderSpacyConfiguration(spacyRequest, result, spacySettings),
    "### Results",
    ...sections,
  ].join("\n\n");
}

export interface RenderGlinerResultsOptions {
  readonly glinerError?: string | null;
  readonly glinerLabels?: readonly string[] | null;
  readonly glinerRequest?: Record<string, unknown> | null;
  readonly glinerSettings?: Record<string, unknown> | null;
  readonly classification?: ClassificationReport | null;
  readonly repository?: string | null;
}

export function renderGlinerResults(
  sourceText: string,
  gliner: Record<string, unknown> | null,
  options?: RenderGlinerResultsOptions,
): string {
  const glinerError = options?.glinerError ?? null;
  const glinerRequest = options?.glinerRequest ?? null;
  const glinerSettings = options?.glinerSettings ?? null;
  const classification = options?.classification ?? null;
  const repository = options?.repository ?? null;

  const source = readText(sourceText);
  validateSavedRequest(glinerRequest, source, true);
  let labels = options?.glinerLabels !== undefined && options.glinerLabels !== null
    ? readSelection([...options.glinerLabels])
    : null;
  if (glinerRequest !== null) {
    const requested = readSelection(projectEntityRequest(glinerRequest).labels);
    if (
      labels !== null
      && (
        requested.length !== labels.length
        || requested.some((label, index) => label !== labels![index])
      )
    ) {
      throw new Error("Requested labels differ from the saved native request");
    }
    labels = requested;
  }

  let result: Record<string, unknown> | null = null;
  let groups: EntityGroup[] = [];
  let outcome: string;
  if (glinerError !== null) {
    if (gliner !== null) {
      throw new Error("A provider cannot have both a response and a transport error");
    }
    outcome = `Provider error: ${renderCell(readText(glinerError, { nonblank: true }))}`;
  } else if (gliner === null) {
    outcome = "Provider unavailable: no response was provided.";
  } else if (hasError(gliner)) {
    outcome = `Provider error: ${renderError(readObject(gliner, new Set(["error"])).error)}`;
  } else {
    result = projectEntityResult(gliner, glinerRequest);
    groups = projectGlinerGroups(result.entities, source, labels);
    outcome = "Status: complete.";
  }
  const state = result === null
    ? "Failed: no successful NER result is available; see the provider outcome."
    : null;

  return [
    "## GLiNER results",
    outcome,
    renderSettingsLink(repository, { gliner: true }),
    renderGlinerConfiguration(glinerRequest, result, glinerSettings, labels, { classification }),
    "### Results",
    "Native GLiNER confidence is between 0 and 1: higher means stronger model "
      + "confidence, not calibrated correctness. It is not comparable to YAKE scores. "
      + "Scores and positions appear only when returned. Repeated text without offsets "
      + "remains separate evidence; no positions or scores are reconstructed. "
      + "GLiNER returns no sentence indexes.",
    renderEntityTables(groups, labels, { prefix: "K", state, gliner: true }),
    renderGlinerEvents(glinerRequest, result),
    ...(classification !== null ? [classification.content] : []),
  ].join("\n\n");
}

export function composeReport(sourceText: string, ...providerSections: string[]): string {
  return `${[renderSource(sourceText), ...providerSections].join("\n\n")}\n`;
}

export interface RenderReportOptions extends RenderSpacyResultsOptions, RenderGlinerResultsOptions {}

export function renderReport(
  sourceText: string,
  spacy: Record<string, unknown> | null,
  gliner: Record<string, unknown> | null,
  options?: RenderReportOptions,
): string {
  return composeReport(
    sourceText,
    renderSpacyResults(sourceText, spacy, options),
    renderGlinerResults(sourceText, gliner, options),
  );
}
