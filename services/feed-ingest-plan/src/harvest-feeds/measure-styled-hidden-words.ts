/** How many words does a page hide from readers with styles that the extractor keeps? */
import { countWords } from "../count-article-words";

type Declarations = (name: string) => string;

// Far enough outside any screen that a reader never scrolls to it.
const OFF_SCREEN_PX = -999;
const WHITE = new Set(["#fff", "#ffffff", "white", "rgb(255,255,255)", "rgb(255, 255, 255)"]);

function hides(read: Declarations): boolean {
  const value = (name: string) => read(name).trim().toLowerCase();
  const offScreen = (name: string) => Number.parseFloat(value(name)) <= OFF_SCREEN_PX;
  return value("display") === "none" || value("visibility") === "hidden" || value("opacity") === "0"
    || Number.parseFloat(value("font-size")) === 0
    || WHITE.has(value("color")) && (WHITE.has(value("background-color")) || WHITE.has(value("background")))
    || ["absolute", "fixed"].includes(value("position")) && (offScreen("left") || offScreen("top"))
    || offScreen("text-indent");
}

function inline(element: Element): Declarations {
  const declared = new Map((element.getAttribute("style") ?? "").split(";").map((part) => {
    const [name, ...rest] = part.split(":");
    return [name!.trim().toLowerCase(), rest.join(":").replace(/!important/iu, "")] as const;
  }));
  return (name) => declared.get(name) ?? "";
}

type StyleRule = { selectorText?: string; style?: { getPropertyValue(name: string): string } };

// The sheet's own rules; rules inside a media query often hide things only in print.
function hiddenBySheets(document: Document): Element[] {
  return [...document.querySelectorAll<HTMLStyleElement>("style")].flatMap((sheet) => {
    let rules: StyleRule[];
    try { rules = [...(sheet.sheet?.cssRules ?? [])] as StyleRule[]; }
    catch { return []; }
    return rules.flatMap((rule) => {
      if (!rule.selectorText || !rule.style || !hides((name) => rule.style!.getPropertyValue(name))) return [];
      try { return [...document.querySelectorAll(rule.selectorText)]; }
      catch { return []; }
    });
  });
}

// The extractor already drops these, so they never reach a model.
function removedByExtractor(element: Element): boolean {
  if (element.hasAttribute("hidden") || element.getAttribute("aria-hidden") === "true") return true;
  const read = inline(element);
  return read("display").trim() === "none" || read("visibility").trim() === "hidden" || read("opacity").trim() === "0";
}

export function countStyledHiddenWords(document: Document): number {
  const hidden = new Set<Element>(hiddenBySheets(document));
  for (const element of document.querySelectorAll("[style]")) if (hides(inline(element))) hidden.add(element);
  const counted = (element: Element): boolean => {
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      if (removedByExtractor(node) || node !== element && hidden.has(node)) return false;
    }
    return document.body?.contains(element) ?? false;
  };
  return [...hidden].filter(counted).reduce((total, element) => total + countWords(element.textContent ?? ""), 0);
}
