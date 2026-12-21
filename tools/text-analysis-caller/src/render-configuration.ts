/** Which effective settings rows explain each saved provider result? */
import {
  OUTPUT_CONTROLS,
  eventStructure,
  projectClassificationRequest,
} from "./project-gliner-analysis";
import type { ClassificationReport } from "./render-classifications";
import {
  formatPythonJson,
  readList,
  readObject,
  readScore,
  readText,
  renderCell,
  renderTable,
} from "./render-tables";

const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function renderSettingsLink(
  repository: string | null | undefined,
  options?: { gliner?: boolean },
): string {
  const gliner = options?.gliner ?? false;
  if (repository === null || repository === undefined) {
    return "Current settings link unavailable: repository context was not provided.";
  }
  const parts = repository.split("/");
  if (
    !REPOSITORY_PATTERN.test(repository)
    || parts.some(part => part === "." || part === "..")
  ) {
    throw new Error("Invalid report repository identifier");
  }
  const path = `config/text-analysis/${gliner ? "gliner/" : ""}settings.json`;
  return `Current settings: [settings.json](/${repository}/blob/main/${path})`;
}

export function readSelection(value: unknown): string[] {
  const selected = readList(value).map(item => readText(item, { nonblank: true }));
  if (selected.length === 0 || new Set(selected).size !== selected.length) {
    throw new Error("Selected values must be nonempty and distinct");
  }
  return selected;
}

export function configuredTypes(
  settings: Record<string, unknown> | null | undefined,
): string[] | null {
  if (settings === null || settings === undefined || !Object.hasOwn(settings, "named_entities")) {
    return null;
  }
  const policy = readObject(settings.named_entities);
  const mapping = readObject(policy.label_map);
  return [...new Set(Object.values(mapping).map(kind => readText(kind, { nonblank: true })))];
}

function rowPair(setting: string, effective: unknown): [string, string] {
  return [renderCell(setting), renderCell(effective)];
}

function renderOperation(
  name: string,
  request: Record<string, unknown> | null,
  result: Record<string, unknown> | null,
  prefix = "",
): string {
  if (result !== null) {
    return `${name} (${prefix}response.json)`;
  }
  if (request !== null) {
    return `${name} (${prefix}request.json; no successful response)`;
  }
  return `Not confirmed; no successful ${prefix}response.json`;
}

export function renderSpacyConfiguration(
  request: Record<string, unknown> | null,
  result: Record<string, unknown> | null,
  settings: Record<string, unknown> | null,
): string {
  const unconfirmed = "Not confirmed; no successful response.json";
  const model = result !== null ? readObject(result.model) : null;
  const effectiveFeatures = result !== null
    ? readList(result.features).map(item => readText(readObject(item).feature, { nonblank: true }))
    : null;
  const rows: [string, string][] = [
    rowPair("Operation", renderOperation("run-ner-spacy", request, result)),
    rowPair("Language", result !== null ? result.language : unconfirmed),
    rowPair("Model profile", model !== null ? model.profile : unconfirmed),
    rowPair(
      "Features (ordered)",
      effectiveFeatures !== null
        ? `${formatPythonJson(effectiveFeatures)} (response.json)`
        : unconfirmed,
    ),
    rowPair(
      "Model identity",
      model !== null ? `${formatPythonJson(model)} (response.json)` : unconfirmed,
    ),
  ];
  if (settings !== null && Object.hasOwn(settings, "named_entities")) {
    const policy = readObject(settings.named_entities);
    const ignoreCase = policy.ignore_case;
    if (typeof ignoreCase !== "boolean") {
      throw new Error("Expected a boolean native case rule");
    }
    rows.push(
      rowPair("Entity label mapping", formatPythonJson(policy.label_map)),
      rowPair(
        "Entity case grouping",
        ignoreCase
          ? "Casefold; retain first spelling (ignore_case=true)"
          : "Exact case; retain first spelling (ignore_case=false)",
      ),
    );
  } else {
    rows.push(rowPair("Entity grouping", "Not recorded; no saved grouping settings"));
  }
  if (settings !== null && Object.hasOwn(settings, "important_terms")) {
    for (const [setting, value] of Object.entries(readObject(settings.important_terms))) {
      rows.push(rowPair(`Important Terms: ${setting}`, formatPythonJson(value)));
    }
  } else {
    rows.push(rowPair("Important Terms settings", "Not recorded"));
  }
  rows.push(rowPair("Entity result limit", "All returned groups retained"));
  return renderTable("A", "spaCy configuration", ["Setting", "Effective value"], rows);
}

export function renderGlinerConfiguration(
  request: Record<string, unknown> | null,
  result: Record<string, unknown> | null,
  settings: Record<string, unknown> | null,
  labels: readonly string[] | null,
  options?: { classification?: ClassificationReport | null },
): string {
  const classification = options?.classification ?? null;
  const rows: [string, string][] = [
    rowPair(
      "Extraction operation",
      renderOperation(
        request !== null && Object.hasOwn(request, "schema")
          ? "analyze-text-gliner"
          : "run-ner-gliner",
        request,
        result,
      ),
    ),
    rowPair(
      "Entity labels (ordered)",
      labels !== null
        ? `${formatPythonJson([...labels])}${request !== null ? " (request.json)" : ""}`
        : "Not recorded; no saved label selection",
    ),
    rowPair(
      "Configured model identity",
      settings !== null
        ? formatPythonJson(readObject(settings.model))
        : "Not recorded; no saved model settings",
    ),
    rowPair("Report grouping", "Exact entity text and requested label (report projection only)"),
    rowPair("Entity result limit", "All returned mentions retained"),
    rowPair(
      "Classification",
      classification !== null
        ? renderOperation(
            classification.request !== null && Object.hasOwn(classification.request, "schema")
              ? "analyze-text-gliner"
              : "classify-text-gliner",
            classification.request,
            classification.result,
            "classification/",
          )
        : "Not requested",
    ),
  ];

  if (classification !== null && classification.request !== null) {
    const projected = projectClassificationRequest(classification.request);
    for (const [name, value] of Object.entries(readObject(projected.tasks))) {
      const task = readObject(value);
      const mode = task.multi_label ? "multi-label" : "single-label";
      rows.push(
        rowPair(
          `Classification task: ${name}`,
          `${mode}; ${formatPythonJson(task.labels)} (classification/request.json)`,
        ),
      );
    }
  }
  if (settings !== null && Object.hasOwn(settings, "entity_confidence_threshold")) {
    const threshold = readScore(settings.entity_confidence_threshold, { confidence: true });
    rows.push(rowPair("Entity confidence default", threshold));
  }
  if (settings !== null && Object.hasOwn(settings, "overlap_policy")) {
    rows.push(rowPair("Native overlap policy (per entity type)", settings.overlap_policy));
  }
  if (request !== null && Object.hasOwn(request, "schema")) {
    const schema = readObject(request.schema);
    if (
      typeof schema.entities === "object"
      && schema.entities !== null
      && !Array.isArray(schema.entities)
    ) {
      rows.push(rowPair("Entity definitions (ordered)", formatPythonJson(schema.entities)));
    }
    const controls = Object.fromEntries(
      OUTPUT_CONTROLS.filter(name => Object.hasOwn(request, name)).map(name => [
        name,
        request[name],
      ]),
    );
    rows.push(
      rowPair(
        "Extraction output controls",
        Object.keys(controls).length > 0 ? formatPythonJson(controls) : "Not recorded",
      ),
    );
    const structure = eventStructure(request);
    rows.push(
      rowPair("Event structure", structure !== null ? formatPythonJson(structure) : "Not requested"),
    );
  }
  if (classification !== null && classification.request !== null) {
    const clsRequest = classification.request;
    const controls = Object.fromEntries(
      OUTPUT_CONTROLS.filter(name => Object.hasOwn(clsRequest, name)).map(name => [
        name,
        clsRequest[name],
      ]),
    );
    rows.push(
      rowPair(
        "Classification output controls",
        Object.keys(controls).length > 0 ? formatPythonJson(controls) : "Not recorded",
      ),
    );
  }
  return renderTable(
    "J",
    "GLiNER configuration",
    ["Setting", "Effective value"],
    rows,
    "Model identity comes from the saved configuration, not NER response metadata. "
      + "Output controls apply to leaf evidence; native aggregate record scores can remain. "
      + "Explicit per-label cutoffs override the saved entity default, including zero. "
      + "The overlap policy applies within each entity type, not across types.",
  );
}
