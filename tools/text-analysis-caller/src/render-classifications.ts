/** How do saved GLiNER classification requests and results render with preserved order and scores? */
import {
  projectClassificationRequest,
  projectClassificationResult,
} from "./project-gliner-analysis";
import {
  readList,
  readObject,
  readScore,
  readText,
  renderCell,
  renderError,
  renderTable,
} from "./render-tables";

export interface ClassificationReport {
  readonly request: Record<string, unknown> | null;
  readonly result: Record<string, unknown> | null;
  readonly content: string;
}

export interface ParsedClassificationTask {
  readonly labels: Record<string, string>;
  readonly multi_label: boolean;
}

export function readClassificationTasks(
  value: unknown,
): Record<string, ParsedClassificationTask> {
  const tasks: Record<string, ParsedClassificationTask> = {};
  for (const [name, rawTask] of Object.entries(readObject(value))) {
    readText(name, { nonblank: true });
    const task = readObject(rawTask, new Set(["labels", "multi_label"]));
    const rawLabels = readObject(task.labels);
    const labelEntries = Object.entries(rawLabels);
    if (labelEntries.length === 0 || typeof task.multi_label !== "boolean") {
      throw new Error("Classification tasks require labels and a boolean mode.");
    }
    const labels: Record<string, string> = {};
    for (const [label, labelText] of labelEntries) {
      readText(label, { nonblank: true });
      labels[label] = readText(labelText, { nonblank: true });
    }
    tasks[name] = { labels, multi_label: task.multi_label };
  }
  if (Object.keys(tasks).length === 0) {
    throw new Error("Classification requires at least one task.");
  }
  return tasks;
}

export function readClassificationSelections(
  result: Record<string, unknown>,
  tasks: Record<string, ParsedClassificationTask>,
  options?: { optionalScores?: boolean },
): Record<string, Record<string, unknown>[]> {
  const optionalScores = options?.optionalScores ?? false;
  const native = readObject(readObject(result, new Set(["classifications"])).classifications);
  const taskNames = Object.keys(tasks);
  const nativeNames = Object.keys(native);
  if (
    nativeNames.length !== taskNames.length
    || nativeNames.some(name => !Object.hasOwn(tasks, name))
  ) {
    throw new Error("Classification results must retain every requested task.");
  }
  const selections: Record<string, Record<string, unknown>[]> = {};
  for (const [name, task] of Object.entries(tasks)) {
    const selected: Record<string, unknown>[] = [];
    for (const value of readList(native[name])) {
      const item = readObject(value);
      const keys = optionalScores && !Object.hasOwn(item, "score")
        ? new Set(["id"])
        : new Set(["id", "score"]);
      selected.push(readObject(item, keys));
    }
    if (!task.multi_label && selected.length > 1) {
      throw new Error("A single-label task returned multiple selections.");
    }
    const ids = selected.map(value => readText(value.id, { nonblank: true }));
    if (new Set(ids).size !== ids.length || ids.some(label => !Object.hasOwn(task.labels, label))) {
      throw new Error("Classification selections must be unique requested IDs.");
    }
    for (const value of selected) {
      if (Object.hasOwn(value, "score")) {
        readScore(value.score, { confidence: true });
      }
    }
    selections[name] = selected;
  }
  return selections;
}

export function renderClassifications(
  source: string,
  response: Record<string, unknown> | null,
  options?: {
    request?: Record<string, unknown> | null;
    error?: string | null;
  },
): ClassificationReport {
  const request = options?.request ?? null;
  const error = options?.error ?? null;
  let tasks: Record<string, ParsedClassificationTask> = {};
  if (request !== null) {
    const projected = projectClassificationRequest(request);
    if (readText(projected.text, { nonblank: true }) !== source) {
      throw new Error("Classification source differs from the displayed source.");
    }
    tasks = readClassificationTasks(projected.tasks);
  }
  let result: Record<string, unknown> | null = null;
  let selections: Record<string, Record<string, unknown>[]> = {};
  let outcome: string;
  if (error !== null) {
    if (response !== null) {
      throw new Error("Classification cannot have both a response and a transport error.");
    }
    outcome = `Classification error: ${renderCell(readText(error, { nonblank: true }))}`;
  } else if (response === null) {
    outcome = "Classification unavailable: no response was saved.";
  } else if (Object.hasOwn(response, "error")) {
    outcome = `Classification error: ${renderError(readObject(response, new Set(["error"])).error)}`;
  } else {
    if (Object.keys(tasks).length === 0 || request === null) {
      throw new Error("Classification results require their saved request.");
    }
    selections = readClassificationSelections(
      projectClassificationResult(response, request),
      tasks,
      { optionalScores: Object.hasOwn(request, "schema") },
    );
    result = response;
    outcome = "Classification status: complete.";
  }
  const hasScores = Object.values(selections).some(selected =>
    selected.some(selection => Object.hasOwn(selection, "score")),
  );
  const rows: string[][] = [];
  for (const [name, task] of Object.entries(tasks)) {
    const selected = selections[name] ?? [];
    for (const selection of selected) {
      const label = readText(selection.id);
      rows.push([
        renderCell(name),
        renderCell(label),
        renderCell(task.labels[label]),
        ...(hasScores ? [renderCell(selection.score)] : []),
      ]);
    }
    if (selected.length === 0) {
      rows.push([
        renderCell(name),
        result !== null ? "No label selected" : "Unavailable",
        ...(hasScores ? ["-"] : []),
        "-",
      ]);
    }
  }
  const note =
    `${outcome}\n\nGLiNER native scores range from zero to one; higher means stronger model `
    + "confidence, not calibrated correctness percentages. Scores appear only when returned. "
    + "Long-text classifier scores can aggregate chunks. Task order follows "
    + "classification/request.json; each task keeps returned selection order. Empty native "
    + "selections remain empty, not errors or invented labels. The native multi-label policy "
    + "can retain its strongest label even when none meets its internal selection threshold; it "
    + "does not guarantee abstention. These are model selections for the requested tasks, not "
    + "feed provenance or publication decisions.";
  const content = renderTable(
    "L",
    "Article classification",
    ["Task", "Selected label ID", "Label text", ...(hasScores ? ["Native score"] : [])],
    rows,
    note,
    { empty: "No classification selections are available; see the operation outcome." },
  );
  return { request, result, content };
}
