/** How is source text composed with spaCy evidence into a Markdown report? */
import {
  configuredTypes,
  readSelection,
  renderSettingsLink,
  renderSpacyConfiguration,
} from "./render-configuration";
import { renderFeature, renderMissingFeature } from "./render-features";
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
): void {
  if (request === null) return;
  const required = ["text", "language"];
  const allowed = new Set(["text", "language", "model_profile", "features"]);
  const keys = Object.keys(request);
  if (
    required.some(key => !Object.hasOwn(request, key))
    || keys.some(key => !allowed.has(key))
  ) {
    throw new Error("Invalid saved native request fields");
  }
  if (readText(request.text) !== source) {
    throw new Error("Saved request text differs from the displayed source");
  }
  readText(request.language, { nonblank: true });
  if (Object.hasOwn(request, "model_profile")) {
    readText(request.model_profile, { nonblank: true });
  }
  if (Object.hasOwn(request, "features")) {
    readSelection(request.features);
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
  validateSavedRequest(spacyRequest, source);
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

export function composeReport(sourceText: string, ...providerSections: string[]): string {
  return `${[renderSource(sourceText), ...providerSections].join("\n\n")}\n`;
}

export function renderReport(
  sourceText: string,
  spacy: Record<string, unknown> | null,
  options?: RenderSpacyResultsOptions,
): string {
  return composeReport(
    sourceText,
    renderSpacyResults(sourceText, spacy, options),
  );
}
