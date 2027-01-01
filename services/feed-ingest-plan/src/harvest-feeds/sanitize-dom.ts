/** Sanitize decoded DOM text, and drop text no reader sees, before a Markdown converter reads the DOM. */
import { sanitizeText } from "@idhazh/common-contracts/source-text";

// Hover text, image descriptions and SVG tooltips: HTML's names for text a page holds but does not show.
const UNSHOWN_ATTRIBUTES = ["alt", "alt-text", "title"];
const UNSHOWN_ELEMENTS = "svg title, svg desc";

export function sanitizeDomText(document: Document): void {
  for (const node of document.querySelectorAll(UNSHOWN_ELEMENTS)) node.remove();
  document.normalize();
  for (const element of document.querySelectorAll("*")) {
    for (const name of UNSHOWN_ATTRIBUTES) element.removeAttribute(name);
    if (element.tagName === "SCRIPT") continue;
    for (const child of element.childNodes) if (child.nodeType === child.TEXT_NODE) {
      const raw = child.textContent ?? "";
      child.textContent = `${/^\s/u.test(raw) ? " " : ""}${sanitizeText(raw)}${/\s$/u.test(raw) ? " " : ""}`;
    }
  }
}
