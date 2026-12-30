/** Which shapes stand for the judges, their answers, the outcomes and the page's few icons? */
import { svg } from "./build-elements";
import type { Outcome, Verdict } from "../declare-report-page";

const point = (angle: number, radius: number) =>
  `${(radius * Math.sin(angle)).toFixed(2)} ${(-radius * Math.cos(angle)).toFixed(2)}`;

/** Circle, square, triangle, diamond, star: one shape per judge, in the judges' order. */
export function judgePath(judge: number, r: number): string {
  switch (judge % 5) {
    case 0: return `M${-r} 0a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
    case 1: return `M${-0.86 * r} ${-0.86 * r}H${0.86 * r}V${0.86 * r}H${-0.86 * r}Z`;
    case 2: return `M0 ${-1.1 * r}L${r} ${0.75 * r}H${-r}Z`;
    case 3: return `M0 ${-1.15 * r}L${1.15 * r} 0L0 ${1.15 * r}L${-1.15 * r} 0Z`;
    default: return `M${Array.from({ length: 10 }, (_, i) => point(i * Math.PI / 5, i % 2 ? 0.5 * r : 1.2 * r)).join("L")}Z`;
  }
}

export const judgeSymbol = (judge: number, size = 16) =>
  svg("svg", { class: `symbol j${judge % 5}`, width: size, height: size, viewBox: "-8 -8 16 16", "aria-hidden": "true" },
    svg("path", { d: judgePath(judge, 6) }));

/** Same is two overlapping discs, different two separate rings, no answer a dashed ring: answers, not grades. */
export function verdictIcon(verdict: Verdict | null, label?: string) {
  const shapes = verdict === "YES"
    ? [svg("circle", { class: "disc", cx: -3, cy: 0, r: 5 }), svg("circle", { class: "disc", cx: 3, cy: 0, r: 5 })]
    : verdict === "NO"
      ? [svg("circle", { class: "ring", cx: -5, cy: 0, r: 3.4 }), svg("circle", { class: "ring", cx: 5, cy: 0, r: 3.4 })]
      : [svg("circle", { class: "ring dashed", cx: 0, cy: 0, r: 5 }), svg("path", { class: "ring", d: "M-3 3L3 -3" })];
  return svg("svg", { class: "verdict-icon", width: 20, height: 14, viewBox: "-10 -7 20 14",
    role: label ? "img" : null, "aria-label": label, "aria-hidden": label ? null : "true" }, ...shapes);
}

export const outcomeGlyphPath = (outcome: Outcome) => ({
  right: "M-4 0L-1 3L4 -3",
  missed_repeat: "M-5.6 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M1.6 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0",
  wrong_merge: "M-3.5 -3.5L3.5 3.5M3.5 -3.5L-3.5 3.5",
  unread: "M-3.5 0H3.5",
  unruled: "M0 -0.5V0.5",
})[outcome];

export const outcomeMark = (outcome: Outcome) =>
  svg("svg", { class: `outcome-mark o-${outcome}`, width: 14, height: 14, viewBox: "-7 -7 14 14", "aria-hidden": "true" },
    svg("rect", { class: "back", x: -7, y: -7, width: 14, height: 14, rx: 3 }),
    svg("path", { class: "glyph", d: outcomeGlyphPath(outcome) }));

/** An error's shape alone, for charts whose colour means something else. */
export const glyphKey = (outcome: Outcome) =>
  svg("svg", { class: "glyph-key", width: 14, height: 14, viewBox: "-7 -7 14 14", "aria-hidden": "true" },
    svg("path", { d: outcomeGlyphPath(outcome) }));

export const lockIcon = (size = 14) =>
  svg("svg", { class: "icon", width: size, height: size, viewBox: "0 0 16 16", "aria-hidden": "true" },
    svg("rect", { x: 3, y: 7, width: 10, height: 7.5, rx: 1.5 }), svg("path", { class: "line", d: "M5 7V5a3 3 0 0 1 6 0v2" }));

/** Two cards sliding into one. */
export const foldMark = () =>
  svg("svg", { class: "fold-mark", width: 32, height: 32, viewBox: "0 0 32 32", "aria-hidden": "true" },
    svg("rect", { class: "card-back", x: 4, y: 7, width: 17, height: 20, rx: 4 }),
    svg("rect", { class: "card-front", x: 11, y: 4, width: 17, height: 20, rx: 4 }),
    svg("path", { class: "line", d: "M15 11h9M15 15h9M15 19h6" }));

/** Diagonal lines for readings not made yet; defined once for every chart. */
export const hatchDefs = () => svg("svg", { class: "defs", "aria-hidden": "true" }, svg("defs", {},
  svg("pattern", { id: "hatch", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" },
    svg("line", { class: "hatch-line", x1: 0, y1: 0, x2: 0, y2: 6 }))));

const EMPTY_ICONS = {
  chart: "M8 40h32M12 36V24M20 36V14M28 36V28M36 36V20",
  note: "M12 6h18l8 8v28H12zM30 6v8h8M18 22h14M18 28h14M18 34h9",
  pairs: "M6 12h22v26H6zM20 8h22v26",
  warning: "M24 6L44 42H4zM24 18v12M24 35v1",
};
export const emptyIcon = (kind: keyof typeof EMPTY_ICONS) =>
  svg("svg", { class: "empty-icon", width: 48, height: 48, viewBox: "0 0 48 48", "aria-hidden": "true" },
    svg("path", { class: "line", d: EMPTY_ICONS[kind] }));
