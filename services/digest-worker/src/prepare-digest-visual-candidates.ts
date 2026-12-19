/** Select bounded source sentences for a digest visual request. */
import type { VisualElement, VisualType, VisualsConfig } from "@idhazh/visuals";
import { sanitizeText, untrustedBlock } from "@idhazh/common-contracts/source-text";
import type { DigestSentence } from "./analyze-digest-article";
import type { VisualElementTable } from "@idhazh/visuals";

export type DigestVisualCandidate = {
  evidence_id: string;
  element: VisualElement;
  sentence: DigestSentence;
};

function codePointLength(text: string): number {
  return Array.from(text).length;
}

function codePointSlice(text: string, start: number, end: number): string {
  return Array.from(text).slice(start, end).join("");
}

function splitWords(text: string): string[] {
  return text.split(/[\p{White_Space}\u001c-\u001f]+/u).filter(Boolean);
}

function snippetSide(text: string, side: "left" | "right"): string {
  if (!text) return "";
  const tokens = splitWords(text);
  if (tokens.length === 0) return "";
  const glued = side === "left" ? !/\s$/u.test(text) : !/^\s/u.test(text);
  const gap = glued ? "" : " ";
  const edge = side === "left" ? tokens[tokens.length - 1]! : tokens[0]!;
  const limit = 5 + (glued && !/[a-z0-9]/iu.test(edge) ? 1 : 0);
  if (side === "left") {
    if (tokens.length > limit) return `... ${tokens.slice(-limit).join(" ")}${gap}`;
    return `${tokens.join(" ")}${gap}`;
  }
  if (tokens.length > limit) return `${gap}${tokens.slice(0, limit).join(" ")} ...`;
  return `${gap}${tokens.join(" ")}`;
}

function localSnippet(candidate: DigestVisualCandidate): string {
  const { sentence, element } = candidate;
  const start = element.span_start - sentence.start_char;
  const end = element.span_end - sentence.start_char;
  let before = codePointSlice(sentence.text, 0, start);
  const excerpt = splitWords(codePointSlice(sentence.text, start, end)).join(" ");
  let after = codePointSlice(sentence.text, end, codePointLength(sentence.text));
  if (before.includes("\n") || after.includes("\n")) {
    const lineBefore = before.slice(before.lastIndexOf("\n") + 1);
    const lineAfter = after.split("\n", 1)[0]!;
    if (/[a-z0-9]/iu.test(lineBefore) || /[a-z0-9]/iu.test(lineAfter)) {
      before = lineBefore;
      after = lineAfter;
    }
  }
  return `${snippetSide(before, "left")}[${excerpt}]${snippetSide(after, "right")}`;
}

function candidateBlock(candidates: readonly DigestVisualCandidate[]): string {
  const lines = ["Source evidence (untrusted local snippets; bracketed text is each reading):"];
  for (const candidate of candidates) {
    lines.push(`${candidate.evidence_id}: ${localSnippet(candidate)}`);
  }
  return `\n\n${untrustedBlock(lines.join("\n\n"))}`;
}

export function digestCandidateBlock(candidates: readonly DigestVisualCandidate[]): string {
  return candidateBlock(candidates);
}

export function digestTimeCandidates(
  candidates: readonly DigestVisualCandidate[],
): DigestVisualCandidate[] {
  const valuesByPrecision = new Map<number, Set<string>>();
  for (const candidate of candidates) {
    const { element } = candidate;
    if (element.kind !== "date" || element.value === null) continue;
    const values = valuesByPrecision.get(element.value.length) ?? new Set<string>();
    values.add(element.value);
    valuesByPrecision.set(element.value.length, values);
  }
  return candidates.filter(candidate => {
    const { element } = candidate;
    return element.kind === "date"
      && element.value !== null
      && (valuesByPrecision.get(element.value.length)?.size ?? 0) >= 2;
  });
}

export function digestEvidenceForms(
  forms: readonly VisualType[],
  candidates: readonly DigestVisualCandidate[],
): VisualType[] {
  const quantities = candidates.filter(candidate => candidate.element.kind === "quantity").length;
  if (quantities < 2) return [];
  const hasTime = digestTimeCandidates(candidates).length > 0;
  return forms.filter(form =>
    (hasTime || (form !== "line" && form !== "slope"))
    && (quantities >= 4 || form !== "slope"),
  );
}

function checkedSentence(sentence: DigestSentence, text: string): DigestSentence | undefined {
  if (
    !Number.isSafeInteger(sentence.start_char)
    || !Number.isSafeInteger(sentence.end_char)
    || sentence.start_char < 0
    || sentence.start_char >= sentence.end_char
    || sentence.end_char > codePointLength(text)
    || codePointSlice(text, sentence.start_char, sentence.end_char) !== sentence.text
  ) return undefined;
  const trimmed = sentence.text.trim();
  if (!trimmed) return undefined;
  const leftTrim = codePointLength(sentence.text) - codePointLength(sentence.text.trimStart());
  const start = sentence.start_char + leftTrim;
  return { text: trimmed, start_char: start, end_char: start + codePointLength(trimmed) };
}

export function prepareDigestVisualCandidates(input: {
  table: VisualElementTable;
  text: string;
  sentences: readonly DigestSentence[];
  visuals: Pick<VisualsConfig, "evidence_max_chars" | "evidence_max_readings">;
}): DigestVisualCandidate[] {
  const sentences = new Map<string, DigestSentence>();
  for (const sentence of input.sentences) {
    const checked = checkedSentence(sentence, input.text);
    if (checked !== undefined) {
      sentences.set(`${checked.start_char}:${checked.end_char}`, checked);
    }
  }

  const orderedSentences = [...sentences.values()].sort(
    (left, right) => left.start_char - right.start_char || left.end_char - right.end_char,
  );
  const elements = [...input.table.elements]
    .filter(element => element.kind === "quantity" || element.kind === "date")
    .sort((left, right) => left.span_start - right.span_start || left.span_end - right.span_end);
  const selected: DigestVisualCandidate[] = [];
  const seen = new Set<string>();
  for (const sentence of orderedSentences) {
    const proposed = [...selected];
    for (const element of elements) {
      if (seen.has(element.element_id) || !(
        sentence.start_char <= element.span_start
        && element.span_start < element.span_end
        && element.span_end <= sentence.end_char
        && codePointSlice(input.text, element.span_start, element.span_end) === element.span_excerpt
      )) continue;
      const prefix = element.kind === "quantity" ? "ev" : "dt";
      proposed.push({
        evidence_id: `${prefix}${proposed.length + 1}`,
        element,
        sentence,
      });
    }
    if (proposed.length === selected.length) continue;
    if (
      proposed.length > input.visuals.evidence_max_readings
      || codePointLength(candidateBlock(proposed)) > input.visuals.evidence_max_chars
    ) continue;
    selected.splice(0, selected.length, ...proposed);
    for (const candidate of selected) seen.add(candidate.element.element_id);
  }
  return selected;
}

export function plainDigestChartWords(value: string): boolean {
  return value.length > 0
    && value === sanitizeText(value)
    && !value.includes("\n")
    && !["[link]", "[omitted]", "<", ">"].some(mark => value.includes(mark));
}
