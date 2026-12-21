/** Keep editorial assignments out of a decoded Digest title and summary. */
import { normalizeSummaryProse } from "@idhazh/common-contracts/schemas/summary";

const PROSE_LINE = /[^\n\r\v\f\x1c-\x1e\u0085\u2028\u2029]+/gu;
const EDITORIAL_HEADINGS = new Set(["classification", "stances"]);

function metadataAssignment(line: string, keys: ReadonlySet<string>) {
  const colon = line.indexOf(":");
  if (colon < 0) return null;
  const key = line.slice(0, colon).trim();
  const visibleKey = normalizeSummaryProse(key).replace(/^["']+|["']+$/gu, "");
  if (!keys.has(visibleKey)) return null;
  // Use the original assignment to decide whether it is safe to remove.
  return { key, value: line.slice(colon + 1).trim() };
}

export function cleanDigestClassificationProse(
  draft: {
    title: string;
    summary: string;
    classification?: { article_kind: string; sentiment: string; stances: Record<string, string> };
  },
  stanceAxisIds: readonly string[],
): string | null {
  const keys = new Set([...EDITORIAL_HEADINGS, "article_kind", "sentiment", ...stanceAxisIds]);
  for (const [line] of draft.title.matchAll(PROSE_LINE)) {
    if (metadataAssignment(line, keys) !== null) return null;
  }

  const labels = new Map<string, string | undefined>([
    ...Object.entries(draft.classification?.stances ?? {}),
    ["article_kind", draft.classification?.article_kind],
    ["sentiment", draft.classification?.sentiment],
  ]);
  let tailStart: number | undefined;
  for (const match of draft.summary.matchAll(PROSE_LINE)) {
    const line = match[0];
    if (!line.trim()) continue;
    const assignment = metadataAssignment(line, keys);
    if (assignment === null) {
      if (tailStart !== undefined) return null;
      continue;
    }
    if (EDITORIAL_HEADINGS.has(assignment.key) || labels.get(assignment.key) !== assignment.value) {
      return null;
    }
    tailStart ??= match.index!;
  }
  if (tailStart === undefined) return draft.summary;
  const prose = draft.summary.slice(0, tailStart);
  return prose.trim() ? prose : null;
}
