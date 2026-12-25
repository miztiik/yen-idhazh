/** How do the report's small building blocks read in HTML? */
import type { ShardResult } from "./declare-test-contracts";

export const escape = Bun.escapeHTML;

export type PageContext = {
  results: readonly ShardResult[];
  models: readonly string[];
  name: (id: string) => string;
  labels: Record<string, string>;
  excerptChars: number;
  fullText: boolean;
  runLink: string | null;
};

/** Production is a square; each small model takes the next shape and colour. */
export const modelClass = (context: PageContext, model: string) => `m${context.models.indexOf(model) % 3}`;

export const marked = (name: string) => `<span class="dot"></span> ${escape(name)}`;

export const paragraphs = (text: string) =>
  text.split(/\n+/u).filter(line => line.trim()).map(line => `<p>${escape(line)}</p>`).join("");

/** `head` and `rows` are HTML; a row's first cell names it. */
export const table = (head: string[], rows: string[][]) => `<div class="scroll"><table>
<thead><tr>${head.join("")}</tr></thead>
<tbody>${rows.map(([first, ...cells]) => `<tr><th scope="row">${first}</th>${cells.join("")}</tr>`).join("")}</tbody></table></div>`;

export const headCell = (html: string, className = "") => `<th scope="col"${className ? ` class="${className}"` : ""}>${html}</th>`;
export const cell = (html: string, className = "") => `<td${className ? ` class="${className}"` : ""}>${html}</td>`;

export type Tab = { key: string; title: string; body: string };

/**
 * One view: a header and panels behind a tab bar. The empty anchors come first, so a
 * link to `#view-tab` opens that panel without a script.
 */
export function tabbedView(id: string, header: string, tabs: Tab[]): string {
  return `<section class="view" id="${id}" aria-labelledby="${id}-title">
${tabs.map((tab, index) => `<a class="anchor t${index + 1}" id="${id}-${tab.key}"></a>`).join("")}
${header}
<nav class="tabs" aria-label="Views">${tabs.map((tab, index) => `<a class="l${index + 1}" href="#${id}-${tab.key}">${tab.title}</a>`).join("")}</nav>
${tabs.map((tab, index) => `<div class="panel v${index + 1}">${tab.body}</div>`).join("\n")}
</section>`;
}
