/** Which effective settings rows explain each saved spaCy result? */
import {
  formatPythonJson,
  readList,
  readObject,
  readText,
  renderCell,
  renderTable,
} from "./render-tables";

const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function renderSettingsLink(
  repository: string | null | undefined,
): string {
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
  const path = "config/text-analysis/settings.json";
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
