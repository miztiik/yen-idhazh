/** How does a chart take one tab stop and let the arrow keys walk its marks? */

const isButton = (node: Element) => node.tagName === "BUTTON";
const number = (node: Element, name: string) => Number(node.getAttribute(name) ?? 0);

/** Left and right step along a row by x; up and down jump to the nearest x in the next row. */
function neighbour(marks: Element[], from: Element, key: string): Element | undefined {
  const row = number(from, "data-row");
  const x = number(from, "data-x");
  const inRow = (wanted: number) => marks.filter(mark => number(mark, "data-row") === wanted)
    .sort((a, b) => number(a, "data-x") - number(b, "data-x"));
  const rows = [...new Set(marks.map(mark => number(mark, "data-row")))].sort((a, b) => a - b);
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const line = inRow(row);
    return line[line.indexOf(from) + (key === "ArrowLeft" ? -1 : 1)];
  }
  if (key === "Home" || key === "End") return key === "Home" ? inRow(row)[0] : inRow(row).at(-1);
  const next = rows[rows.indexOf(row) + (key === "ArrowUp" ? -1 : 1)];
  return next === undefined ? undefined
    : inRow(next).sort((a, b) => Math.abs(number(a, "data-x") - x) - Math.abs(number(b, "data-x") - x))[0];
}

/** Marks carry class "mark" with data-row and data-x. Returns a refresh to run after each redraw. */
export function roveMarks(chart: Element) {
  const marks = () => [...chart.querySelectorAll(".mark")];
  function hold(active: Element | undefined) {
    const all = marks();
    const chosen = active && all.includes(active) ? active : all.find(mark => mark.getAttribute("tabindex") === "0") ?? all[0];
    for (const mark of all) mark.setAttribute("tabindex", mark === chosen ? "0" : "-1");
  }
  chart.addEventListener("focusin", event => hold(event.target as Element));
  chart.addEventListener("keydown", event => {
    const { key } = event as KeyboardEvent;
    const from = (event.target as Element).closest(".mark");
    if (!from) return;
    if ((key === "Enter" || key === " ") && !isButton(from)) {
      event.preventDefault();
      from.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      return;
    }
    if (!/^(Arrow(Left|Right|Up|Down)|Home|End)$/u.test(key)) return;
    event.preventDefault();
    event.stopPropagation();
    (neighbour(marks(), from, key) as HTMLElement | undefined)?.focus();
  });
  return () => hold(undefined);
}
