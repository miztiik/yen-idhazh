/** How do historical and current GLiNER wire payloads project into report-only evidence? */
import { sliceCodepoints, toCodepoints } from "./codepoints";
import { EVENT_FIELDS, OUTPUT_CONTROLS } from "./contracts/caller-settings.schema";
import { readInteger, readList, readObject, readScore, readText } from "./render-tables";

export { EVENT_FIELDS, OUTPUT_CONTROLS };

const ALLOWED_REQUEST_KEYS = new Set<string>(["text", "schema", ...OUTPUT_CONTROLS]);
const ALLOWED_ENTITY_CONFIG_KEYS = new Set(["description", "dtype", "threshold"]);
const ALLOWED_EVENT_STRUCTURE_KEYS = new Set(["fields", "mode", "anchor", "occurrence_policy"]);
const ALLOWED_OCCURRENCE_POLICIES = new Set([
  undefined,
  null,
  "all",
  "first",
  "error_on_ambiguous",
  "latent_all",
]);
const ALLOWED_EVENT_FIELD_KEYS = new Set([
  "name",
  "dtype",
  "description",
  "threshold",
  "cardinality",
  "exclusive",
]);

function nativeRequest(request: Record<string, unknown>): Record<string, unknown> {
  const keys = Object.keys(request);
  if (
    !Object.hasOwn(request, "text")
    || !Object.hasOwn(request, "schema")
    || keys.some(key => !ALLOWED_REQUEST_KEYS.has(key))
  ) {
    throw new Error("Invalid saved native request fields.");
  }
  readText(request.text, { nonblank: true });
  for (const name of OUTPUT_CONTROLS) {
    if (Object.hasOwn(request, name) && typeof request[name] !== "boolean") {
      throw new Error("Native output controls must be booleans.");
    }
  }
  return readObject(request.schema);
}

function entityConfiguration(value: unknown): Map<string, Record<string, unknown>> {
  if (Array.isArray(value)) {
    const labels = value.map(label => readText(label, { nonblank: true }));
    if (labels.length === 0 || new Set(labels).size !== labels.length) {
      throw new Error("Entity labels must be nonempty and distinct.");
    }
    return new Map(labels.map(label => [label, {}]));
  }
  const entities = readObject(value);
  const entries = Object.entries(entities);
  if (entries.length === 0) {
    throw new Error("Entity labels must not be empty.");
  }
  const configurations = new Map<string, Record<string, unknown>>();
  for (const [label, raw] of entries) {
    readText(label, { nonblank: true });
    let configuration: Record<string, unknown>;
    if (typeof raw === "string") {
      configuration = { description: readText(raw, { nonblank: true }) };
    } else {
      configuration = readObject(raw);
      if (Object.keys(configuration).some(key => !ALLOWED_ENTITY_CONFIG_KEYS.has(key))) {
        throw new Error("Unknown native entity configuration.");
      }
      if (configuration.description !== undefined && configuration.description !== null) {
        readText(configuration.description, { nonblank: true });
      }
      if (
        configuration.dtype !== undefined
        && configuration.dtype !== null
        && configuration.dtype !== "str"
        && configuration.dtype !== "list"
      ) {
        throw new Error("Invalid native entity dtype.");
      }
      if (configuration.threshold !== undefined && configuration.threshold !== null) {
        readScore(configuration.threshold, { confidence: true });
      }
    }
    configurations.set(label, configuration);
  }
  return configurations;
}

export function eventStructure(
  request: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (request === null || request === undefined || !Object.hasOwn(request, "schema")) {
    return null;
  }
  const schema = nativeRequest(request);
  if (!Object.hasOwn(schema, "structures")) {
    return null;
  }
  const structures = readObject(schema.structures, new Set(["events"]));
  const structure = readObject(structures.events);
  if (
    !Object.hasOwn(structure, "fields")
    || !Object.hasOwn(structure, "mode")
    || !Object.hasOwn(structure, "anchor")
    || Object.keys(structure).some(key => !ALLOWED_EVENT_STRUCTURE_KEYS.has(key))
    || structure.mode !== "natural"
    || structure.anchor !== "action"
  ) {
    throw new Error("Events require the native action-anchored structure.");
  }
  if (!ALLOWED_OCCURRENCE_POLICIES.has(structure.occurrence_policy as string | null | undefined)) {
    throw new Error("Invalid native occurrence policy.");
  }
  const fields = readList(structure.fields).map(field => readObject(field));
  const fieldNames = fields.map(field => field.name);
  if (
    fieldNames.length !== EVENT_FIELDS.length
    || EVENT_FIELDS.some((expected, index) => fieldNames[index] !== expected)
  ) {
    throw new Error("Event fields must retain their declared role order.");
  }
  fields.forEach((field, index) => {
    if (Object.keys(field).some(key => !ALLOWED_EVENT_FIELD_KEYS.has(key))) {
      throw new Error("Unknown native event field.");
    }
    const expectedDtype = index === 0 ? "str" : "list";
    const expectedCardinality = index === 0 ? "required_one" : "zero_or_more";
    const exclusive = Object.hasOwn(field, "exclusive") ? field.exclusive : false;
    if (
      field.dtype !== expectedDtype
      || field.cardinality !== expectedCardinality
      || typeof exclusive !== "boolean"
    ) {
      throw new Error("Event roles require their native dtype and cardinality.");
    }
    if (field.description !== undefined && field.description !== null) {
      readText(field.description, { nonblank: true });
    }
    if (field.threshold !== undefined && field.threshold !== null) {
      readScore(field.threshold, { confidence: true });
    }
  });
  return structure;
}

function outputProfile(
  request: Record<string, unknown>,
  leaves: readonly unknown[],
  classification = false,
): [boolean, boolean] {
  if (OUTPUT_CONTROLS.some(name => Object.hasOwn(request, name))) {
    return [Boolean(request.include_confidence), Boolean(request.include_spans)];
  }
  if (leaves.every(value => typeof value === "string")) {
    return [false, false];
  }
  const expectedKeys = classification
    ? new Set(["label", "confidence"])
    : new Set(["text", "confidence", "start", "end"]);
  if (
    leaves.every(value => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
      const keys = Object.keys(value);
      return keys.length === expectedKeys.size && keys.every(key => expectedKeys.has(key));
    })
  ) {
    return [true, true];
  }
  throw new Error("Flagless native evidence must be wholly historical-rich or current-compact.");
}

function valuesList(value: unknown, scalar: boolean): unknown[] {
  if (scalar) {
    return value === null || value === "" ? [] : [value];
  }
  return readList(value);
}

function readLeaf(
  value: unknown,
  source: string,
  sourcePoints: readonly string[],
  profile: readonly [boolean, boolean],
): Record<string, unknown> {
  const [confidence, spans] = profile;
  if (!confidence && !spans) {
    const text = readText(value, { nonblank: true });
    if (!source.includes(text)) {
      throw new Error("Native source-backed evidence must occur verbatim in the input.");
    }
    return { text };
  }
  const keys = new Set<string>(["text"]);
  if (confidence) keys.add("confidence");
  if (spans) {
    keys.add("start");
    keys.add("end");
  }
  const leaf = readObject(value, keys);
  const text = readText(leaf.text, { nonblank: true });
  if (confidence) {
    readScore(leaf.confidence, { confidence: true });
  }
  if (!spans && !source.includes(text)) {
    throw new Error("Native source-backed evidence must occur verbatim in the input.");
  }
  if (spans) {
    const start = readInteger(leaf.start);
    const end = readInteger(leaf.end);
    if (
      start >= end
      || end > sourcePoints.length
      || sliceCodepoints(sourcePoints, start, end) !== text
    ) {
      throw new Error("Native evidence does not match the saved Unicode source.");
    }
  }
  return leaf;
}

function projectRecords(
  value: unknown,
  structure: Record<string, unknown>,
  source: string,
  sourcePoints: readonly string[],
  profile: readonly [boolean, boolean],
): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = [];
  const seenRecords = new Set<string>();
  const bound = new Set<string>();
  const exclusive = new Set<string>();
  const fields = readList(structure.fields).map(field => readObject(field));
  const eventFieldSet = new Set<string>(EVENT_FIELDS);

  for (const rawRecord of readList(value)) {
    const raw = readObject(rawRecord);
    const nonConfidenceKeys = Object.keys(raw).filter(key => key !== "confidence");
    if (
      nonConfidenceKeys.length !== eventFieldSet.size
      || nonConfidenceKeys.some(key => !eventFieldSet.has(key))
    ) {
      throw new Error("Event candidates must retain exactly their declared roles.");
    }
    const record: Record<string, unknown> = {};
    if (Object.hasOwn(raw, "confidence")) {
      readScore(raw.confidence, { confidence: true });
      record.confidence = raw.confidence;
    }
    const recordParts: string[] = [];
    for (const field of fields) {
      const name = readText(field.name);
      const values = valuesList(raw[name], name === "action");
      if (name === "action" && values.length === 0) {
        throw new Error("Event candidates require a nonempty action.");
      }
      const leaves = values.map(item => readLeaf(item, source, sourcePoints, profile));
      record[name] = name === "action" ? leaves[0]! : leaves;
      const seen = new Set<string>();
      const isExclusive = Boolean(field.exclusive);
      if (profile[1]) {
        for (const leaf of leaves) {
          const identity = `${readInteger(leaf.start)}:${readInteger(leaf.end)}`;
          if (
            seen.has(identity)
            || exclusive.has(identity)
            || (isExclusive && bound.has(identity))
          ) {
            throw new Error("Event occurrences violate native binding constraints.");
          }
          seen.add(identity);
          bound.add(identity);
          if (isExclusive) exclusive.add(identity);
        }
      }
      recordParts.push(`${name}=[${[...seen].sort().join(",")}]`);
    }
    const identityRecord = recordParts.join(";");
    if (profile[1]) {
      if (seenRecords.has(identityRecord)) {
        throw new Error("Event candidates must retain distinct source bindings.");
      }
      seenRecords.add(identityRecord);
    }
    records.push(record);
  }
  return records;
}

export function projectEntityRequest(
  request: Record<string, unknown>,
): { text: unknown; labels: unknown } {
  if (!Object.hasOwn(request, "schema")) {
    const historical = readObject(request, new Set(["text", "labels"]));
    return { text: historical.text, labels: historical.labels };
  }
  const schema = nativeRequest(request);
  const schemaKeys = Object.keys(schema);
  if (
    !Object.hasOwn(schema, "entities")
    || schemaKeys.some(key => key !== "entities" && key !== "structures")
  ) {
    throw new Error("The caller extraction schema requires entities and optional events.");
  }
  const entities = entityConfiguration(schema.entities);
  eventStructure(request);
  return { text: request.text, labels: [...entities.keys()] };
}

export function projectEntityResult(
  response: Record<string, unknown>,
  request: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (request === null || request === undefined || !Object.hasOwn(request, "schema")) {
    const historical = readObject(response, new Set(["entities"]));
    for (const value of readList(historical.entities)) {
      readObject(value, new Set(["text", "label", "score", "start_char", "end_char"]));
    }
    return historical;
  }
  projectEntityRequest(request);
  const schema = readObject(request.schema);
  const configured = entityConfiguration(schema.entities);
  const structure = eventStructure(request);
  const native = readObject(readObject(response, new Set(["result"])).result);
  const allowedNativeKeys = structure !== null
    ? new Set(["entities", "events"])
    : new Set(["entities"]);
  if (
    !Object.hasOwn(native, "entities")
    || Object.keys(native).some(key => !allowedNativeKeys.has(key))
  ) {
    throw new Error("Native extraction returned missing or unknown tasks.");
  }
  const rawEntities = readObject(native.entities);
  for (const label of Object.keys(rawEntities)) {
    if (!configured.has(label)) {
      throw new Error("Native entity types must belong to the saved request.");
    }
  }
  const leaves: unknown[] = [];
  for (const [label, values] of Object.entries(rawEntities)) {
    const scalar = configured.get(label)?.dtype === "str";
    leaves.push(...valuesList(values, scalar));
  }
  const eventFieldSet = new Set<string>(EVENT_FIELDS);
  if (Object.hasOwn(native, "events")) {
    for (const value of readList(native.events)) {
      const record = readObject(value);
      const nonConfidenceKeys = Object.keys(record).filter(key => key !== "confidence");
      if (
        nonConfidenceKeys.length !== eventFieldSet.size
        || nonConfidenceKeys.some(key => !eventFieldSet.has(key))
      ) {
        throw new Error("Event candidates must retain exactly their declared roles.");
      }
      for (const name of EVENT_FIELDS) {
        leaves.push(...valuesList(record[name], name === "action"));
      }
    }
  }
  const profile = outputProfile(request, leaves);
  const source = readText(request.text, { nonblank: true });
  const sourcePoints = toCodepoints(source);
  const entities: Record<string, unknown>[] = [];
  for (const [label, values] of Object.entries(rawEntities)) {
    const seen = new Set<string>();
    const scalar = configured.get(label)?.dtype === "str";
    for (const value of valuesList(values, scalar)) {
      const mention = readLeaf(value, source, sourcePoints, profile);
      const entity: Record<string, unknown> = { text: mention.text, label };
      if (profile[0]) {
        entity.score = mention.confidence;
      }
      if (profile[1]) {
        entity.start_char = mention.start;
        entity.end_char = mention.end;
        const identity = `${readInteger(mention.start)}:${readInteger(mention.end)}`;
        if (seen.has(identity)) {
          throw new Error("Native entity occurrences must be distinct.");
        }
        seen.add(identity);
      }
      entities.push(entity);
    }
  }
  const projected: Record<string, unknown> = { entities };
  if (structure !== null && Object.hasOwn(native, "events")) {
    projected.events = projectRecords(native.events, structure, source, sourcePoints, profile);
  }
  return projected;
}

export function projectClassificationRequest(
  request: Record<string, unknown>,
): { text: unknown; tasks: unknown } {
  if (!Object.hasOwn(request, "schema")) {
    const historical = readObject(request, new Set(["text", "tasks"]));
    return { text: historical.text, tasks: historical.tasks };
  }
  const schema = readObject(nativeRequest(request), new Set(["classifications"]));
  const tasks: Record<string, unknown> = {};
  for (const value of readList(schema.classifications)) {
    const task = readObject(value, new Set(["task", "labels", "multi_label"]));
    const name = readText(task.task, { nonblank: true });
    if (Object.hasOwn(tasks, name)) {
      throw new Error("Saved classification task names must be distinct.");
    }
    tasks[name] = { labels: task.labels, multi_label: task.multi_label };
  }
  return { text: request.text, tasks };
}

export function projectClassificationResult(
  response: Record<string, unknown>,
  request: Record<string, unknown>,
): Record<string, unknown> {
  if (!Object.hasOwn(request, "schema")) {
    return readObject(response, new Set(["classifications"]));
  }
  projectClassificationRequest(request);
  const native = readObject(readObject(response, new Set(["result"])).result);
  const leaves: unknown[] = [];
  for (const prediction of Object.values(native)) {
    if (prediction === null) continue;
    leaves.push(...(Array.isArray(prediction) ? prediction : [prediction]));
  }
  const profile = outputProfile(request, leaves, true);
  const classifications: Record<string, unknown> = {};
  for (const [name, prediction] of Object.entries(native)) {
    const values = prediction === null
      ? []
      : Array.isArray(prediction) ? prediction : [prediction];
    const selections = values.map(value => {
      if (profile[0]) {
        const selection = readObject(value, new Set(["label", "confidence"]));
        return { id: selection.label, score: selection.confidence };
      }
      return { id: readText(value, { nonblank: true }) };
    });
    classifications[name] = selections;
  }
  return { classifications };
}
