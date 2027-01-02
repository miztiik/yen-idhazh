/** How does a mark's detail appear on hover and on focus, and leave on Escape? */
import { el, type Child } from "./build-elements";

export type Tooltip = {
  /** `shown` runs with true when the detail appears and false when it goes. */
  hint(target: Element, content: () => Child[], shown?: (on: boolean) => void): void;
  hide(): void;
};

export function installTooltip(): Tooltip {
  const box = el("div", { class: "tooltip", role: "tooltip", id: "tooltip" });
  box.hidden = true;
  document.body.append(box);
  let current: { target: Element; shown?: (on: boolean) => void } | null = null;

  function hide() {
    if (!current) return;
    current.shown?.(false);
    current.target.removeAttribute("aria-describedby");
    current = null;
    box.hidden = true;
  }
  function place() {
    if (!current) return;
    if (!current.target.isConnected) {
      hide();
      return;
    }
    const rect = current.target.getBoundingClientRect();
    const size = box.getBoundingClientRect();
    const width = document.documentElement.clientWidth || 1280;
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - size.width / 2, width - size.width - 8));
    const above = rect.top - size.height - 8;
    box.style.left = `${left + window.scrollX}px`;
    box.style.top = `${(above >= 8 ? above : rect.bottom + 8) + window.scrollY}px`;
  }
  function show(target: Element, content: () => Child[], shown?: (on: boolean) => void) {
    hide();
    current = { target, shown };
    box.replaceChildren(...content().filter(Boolean).map(child => child instanceof Node ? child : document.createTextNode(String(child))));
    box.hidden = false;
    target.setAttribute("aria-describedby", "tooltip");
    place();
    shown?.(true);
  }
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") hide();
  });
  // Focusing a mark may scroll it into view, so the detail follows the mark rather than closing.
  document.addEventListener("scroll", place, { capture: true, passive: true });
  return {
    hint(target, content, shown) {
      target.addEventListener("pointerenter", () => show(target, content, shown));
      target.addEventListener("focus", () => show(target, content, shown));
      target.addEventListener("pointerleave", hide);
      target.addEventListener("blur", hide);
    },
    hide,
  };
}
