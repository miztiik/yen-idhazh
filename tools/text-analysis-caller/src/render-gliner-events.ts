/** How are native GLiNER event bindings rendered as unverified linked candidates? */
import { EVENT_FIELDS, eventStructure } from "./project-gliner-analysis";
import { readList, readObject, renderCell, renderTable } from "./render-tables";

function renderMention(value: unknown): string {
  const leaf = readObject(value);
  const text = renderCell(leaf.text);
  const metadata: string[] = [];
  if (Object.hasOwn(leaf, "start")) {
    metadata.push(`[${String(leaf.start)}, ${String(leaf.end)})`);
  }
  if (Object.hasOwn(leaf, "confidence")) {
    metadata.push(`score ${renderCell(leaf.confidence)}`);
  }
  return text + (metadata.length > 0 ? ` (${metadata.join("; ")})` : "");
}

export function renderGlinerEvents(
  request: Record<string, unknown> | null,
  result: Record<string, unknown> | null,
): string {
  const note =
    "Linked candidates, not verified completed events. Matching source spans does not prove "
    + "that their links to the action are correct. Each row preserves the native action "
    + "and returned participants, times and places in their original order. Missing roles stay "
    + "empty; positions and field scores appear only when returned. Record scores are native "
    + "aggregates, not calibrated correctness probabilities.";
  let empty: string;
  let records: Record<string, unknown>[];
  if (request === null) {
    empty = "Unavailable: no extraction request was saved; event selection is unknown.";
    records = [];
  } else if (eventStructure(request) === null) {
    empty = "Not requested: the saved extraction schema did not select event records.";
    records = [];
  } else if (result === null) {
    empty = "Failed: no successful event evidence is available; see the provider outcome.";
    records = [];
  } else if (!Object.hasOwn(result, "events")) {
    empty = "No candidates were returned; the successful native result omitted empty records.";
    records = [];
  } else {
    empty = "No candidates were returned for the requested event structure.";
    records = readList(result.events).map(record => readObject(record));
  }
  const aggregate = records.some(record => Object.hasOwn(record, "confidence"));
  const rows = records.map(record => {
    const row = [renderMention(record.action)];
    for (const name of EVENT_FIELDS.slice(1)) {
      row.push(readList(record[name]).map(value => renderMention(value)).join("<br>"));
    }
    if (aggregate) {
      row.push(Object.hasOwn(record, "confidence") ? renderCell(record.confidence) : "");
    }
    return row;
  });
  return renderTable(
    "M",
    "Event candidates",
    [
      "Action",
      "Actors",
      "Objects",
      "Times",
      "Places",
      ...(aggregate ? ["Record score"] : []),
    ],
    rows,
    note,
    { empty },
  );
}
