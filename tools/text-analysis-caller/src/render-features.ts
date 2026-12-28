/** How does each selected spaCy feature retain its native fields in a report table? */
import {
  projectSpacyGroups,
  readSpan,
  renderEntityTables,
  renderEvidence,
  renderOffset,
} from "./render-entities";
import {
  readInteger,
  readList,
  readObject,
  readScore,
  readText,
  renderCell,
  renderTable,
} from "./render-tables";

export const TERM_NOTE =
  "Native term order is retained. Lower YAKE scores rank higher within the same "
  + "article and settings; they are not percentages, confidence probabilities or "
  + "editorial quality grades. Occurrence counts are frequency, not weights.";

export function renderTerms(
  data: unknown,
  source: string,
  empty = "No results were returned.",
): string {
  const rows: string[][] = [];
  if (data !== null && data !== undefined) {
    const terms = readObject(data, new Set(["terms"]));
    readList(terms.terms).forEach((value, index) => {
      const term = readObject(value, new Set(["text", "score", "occurrences"]));
      const text = readText(term.text, { nonblank: true });
      const occurrences = readList(term.occurrences).map(span => readSpan(span, source));
      if (occurrences.length === 0 || occurrences[0]?.text !== text) {
        throw new Error("Ranked terms must retain their first source spelling");
      }
      occurrences.sort((left, right) => {
        const startDiff = readInteger(left.start_char) - readInteger(right.start_char);
        return startDiff !== 0
          ? startDiff
          : readInteger(left.end_char) - readInteger(right.end_char);
      });
      rows.push([
        String(index + 1),
        renderCell(text),
        String(occurrences.length),
        renderCell(readScore(term.score)),
        occurrences.map(span => renderEvidence(span)).join("<br>"),
      ]);
    });
  }
  return renderTable(
    "C",
    "Important Terms",
    ["Rank", "Phrase", "Occurrence count", "Native YAKE score", "Source positions"],
    rows,
    TERM_NOTE,
    { empty },
  );
}

export function renderFeature(
  name: string,
  data: unknown,
  source: string,
  types: readonly string[] | null,
): string {
  if (name === "named_entities") {
    const parsed = readObject(data, new Set(["entities"]));
    return renderEntityTables(projectSpacyGroups(parsed.entities, source), types, {
      prefix: "B",
    });
  }
  if (name === "important_terms") {
    return renderTerms(data, source);
  }
  if (name === "entities" || name === "sentences" || name === "noun_phrases") {
    const [key, letter, title] = {
      entities: ["mentions", "D", "Raw entities"] as const,
      sentences: ["sentences", "E", "Sentences"] as const,
      noun_phrases: ["phrases", "F", "Noun phrases"] as const,
    }[name];
    const parsed = readObject(data, new Set([key]));
    const rows = readList(parsed[key]).map(item => {
      const span = readSpan(item, source, { label: name === "entities" });
      const row = [renderCell(span.text)];
      if (name === "entities") {
        row.push(renderCell(span.label));
      }
      row.push(renderOffset(span), renderCell(span.sentence_index));
      return row;
    });
    const columns = [
      "Text",
      ...(name === "entities" ? ["Label"] : []),
      "Offsets",
      "Sentence",
    ];
    return renderTable(letter, title, columns, rows);
  }
  if (name === "relations") {
    const parsed = readObject(data, new Set(["relations"]));
    const relationKeys = new Set([
      "sentence_index",
      "action",
      "actors",
      "objects",
      "times",
      "places",
    ]);
    const rows = readList(parsed.relations).map(rawItem => {
      const item = readObject(rawItem, relationKeys);
      const sentence = readInteger(item.sentence_index);
      const action = readSpan(item.action, source);
      const groups = (["actors", "objects", "times", "places"] as const).map(key =>
        readList(item[key]).map(span => readSpan(span, source)),
      );
      const allSpans = [action, ...groups.flat()];
      if (groups[0]!.length === 0 || allSpans.some(span => span.sentence_index !== sentence)) {
        throw new Error("Relation evidence must remain in one sentence and have an actor");
      }
      return [
        renderEvidence(action),
        ...groups.map(group => group.map(span => renderEvidence(span)).join("<br>")),
        renderCell(sentence),
      ];
    });
    return renderTable(
      "G",
      "Relations",
      ["Action", "Actors", "Objects", "Times", "Places", "Sentence"],
      rows,
    );
  }
  if (name === "linguistic_tokens") {
    const parsed = readObject(data, new Set(["tokens"]));
    const tokenKeys = new Set([
      "text",
      "start_char",
      "end_char",
      "sentence_index",
      "lemma",
      "part_of_speech",
      "dependency",
      "head_index",
      "morphology",
    ]);
    const rows = readList(parsed.tokens).map(rawItem => {
      const item = readObject(rawItem, tokenKeys);
      const span = readSpan(
        {
          text: item.text,
          start_char: item.start_char,
          end_char: item.end_char,
          sentence_index: item.sentence_index,
        },
        source,
      );
      for (const key of ["lemma", "part_of_speech", "dependency", "morphology"] as const) {
        if (item[key] !== null) {
          readText(item[key]);
        }
      }
      if (
        item.head_index !== null
        && (
          typeof item.head_index !== "number"
          || !Number.isInteger(item.head_index)
          || Object.is(item.head_index, -0)
        )
      ) {
        throw new Error("Expected an integer or null head index");
      }
      return [
        renderCell(span.text),
        renderOffset(span),
        renderCell(span.sentence_index),
        renderCell(item.lemma),
        renderCell(item.part_of_speech),
        renderCell(item.dependency),
        renderCell(item.head_index),
        renderCell(item.morphology),
      ];
    });
    return renderTable(
      "H",
      "Tokens",
      [
        "Text",
        "Offsets",
        "Sentence",
        "Lemma",
        "Part of speech",
        "Dependency",
        "Head",
        "Morphology",
      ],
      rows,
    );
  }
  if (name === "document_metrics") {
    const metricOrder = [
      "codepoint_count",
      "utf8_byte_count",
      "token_count",
      "sentence_count",
      "entity_count",
      "relation_count",
    ] as const;
    const parsed = readObject(data, new Set(metricOrder));
    const rows = metricOrder.map(key => {
      if (parsed[key] !== null || key !== "relation_count") {
        readInteger(parsed[key]);
      }
      return [renderCell(key), renderCell(parsed[key])];
    });
    return renderTable("I", "Document metrics", ["Metric", "Native value"], rows);
  }
  throw new Error(`Unknown spaCy feature: ${name}`);
}

export function renderMissingFeature(
  name: string,
  source: string,
  types: readonly string[] | null,
  state: string,
): string {
  if (name === "named_entities") {
    return renderEntityTables([], types, { prefix: "B", state });
  }
  return renderTerms(null, source, state);
}
