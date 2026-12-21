/** Render a self-contained review sheet without treating source or model text as markup. */
import type { VisualData } from "@idhazh/common-contracts/schemas/visual-data";
import type { DigestReviewQueue, ReviewPopulation, ReviewRow } from "./digest-review-queue";

const style = `
:root { color-scheme: light dark; }
body { font: 16px/1.5 system-ui, sans-serif; margin: 0 auto; max-width: 60rem; padding: 2rem 1rem; }
h1 { margin-bottom: 0; }
.census { color: #666; margin: .25rem 0 2rem; }
section { margin-bottom: 3rem; }
article { border-top: 1px solid #8884; padding: 1rem 0; }
article h3 { font-size: 1rem; margin: 0 0 .25rem; }
.bars { display: grid; gap: .3rem; margin: .6rem 0; }
.bar { align-items: center; display: grid; gap: .5rem; grid-template-columns: 10rem 1fr auto; }
.bar b { background: #4c6ef5; border-radius: 2px; font-size: 0; height: 1rem; }
.bar span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.why { color: #666; font-size: .875rem; margin: .25rem 0; }
.empty { color: #666; font-style: italic; }
`;

const blurb: Record<ReviewPopulation, string> = {
  published: "A chart was drawn and the day publishes it.",
  rejected: "A chart was drafted and the item carries none anyway. A decision that came to nothing carries no plan to draw.",
  none: "No chart was drafted. This is the majority answer by design.",
};

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
}

export function renderReviewBars(data: VisualData): string {
  const held = new Map(data.marks.map(mark => [mark.mark_id, mark]));
  const names = data.encoding.category.map(id => held.get(id)?.text ?? "");
  const figures = data.encoding.quantity.map(id => held.get(id)?.value ?? "0");
  const longest = Math.max(0, ...figures.map(figure => Math.abs(Number(figure))));
  if (!names.length || names.length !== figures.length || longest === 0) return "";
  return `<div class="bars">${figures.map((figure, index) =>
    `<div class="bar"><span>${escapeHtml(names[index]!)}</span>`
    + `<b style="width:${(100 * Math.abs(Number(figure)) / longest).toFixed(1)}%">.</b>`
    + `<i>${escapeHtml(figure)}</i></div>`).join("\n")}</div>`;
}

function card(row: ReviewRow, bars: string): string {
  const note = (text: string | null) => text === null ? "" : `<p class="why">${escapeHtml(text)}</p>`;
  return `<article><h3>${escapeHtml(row.title ?? row.item_id)}</h3>`
    + `<p class="why"><a href="${escapeHtml(row.source_url)}" rel="noreferrer noopener">the source</a>`
    + ` &middot; ${escapeHtml(row.item_id)}</p>${bars}${note(row.alt_text)}`
    + `${note(row.none_reason === null ? null : `gate: ${row.none_reason}`)}${note(row.rationale)}</article>`;
}

export function renderDigestReview(input: {
  date: string;
  census: DigestReviewQueue["census"];
  rows: readonly { row: ReviewRow; bars: string }[];
}): string {
  const title = `Visual review - ${escapeHtml(input.date)}`;
  const counts = input.census.map(({ kept, seen, population }) => `${kept} of ${seen} ${population}`).join(", ");
  const sections = input.census.map(({ population, kept, seen }) => {
    const cards = input.rows.filter(value => value.row.population === population)
      .map(({ row, bars }) => card(row, bars));
    return `<section id="${population}"><h2>${population} (${kept} of ${seen})</h2>`
      + `<p class="why">${blurb[population]}</p>`
      + (cards.length ? cards.join("\n") : '<p class="empty">Nothing in this population today.</p>')
      + "</section>";
  });
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>`
    + `<style>${style}</style></head><body><h1>${title}</h1>`
    + `<p class="census">${counts}. This page judges nothing and publishes nothing.</p>`
    + `${sections.join("\n")}</body></html>\n`;
}
