/** How are the page's elements built, with every piece of data written as text? */

export type Child = Node | string | number | null | undefined | false;
type Listeners = { [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void };
type Attributes = { [name: string]: string | number | boolean | null | undefined | Listeners; on?: Listeners };

function fill(node: Element, attributes: Attributes, children: readonly Child[]) {
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "on") {
      for (const [type, listener] of Object.entries(value as Listeners)) node.addEventListener(type, listener as EventListener);
    } else if (name === "style") {
      throw new Error("The page's policy refuses style attributes; use a class or the style object");
    } else if (value !== null && value !== undefined && value !== false) {
      node.setAttribute(name, value === true ? "" : String(value));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Attributes = {}, ...children: Child[]) =>
  fill(document.createElement(tag), attributes, children) as HTMLElementTagNameMap[K];

export const svg = (tag: string, attributes: Attributes = {}, ...children: Child[]) =>
  fill(document.createElementNS("http://www.w3.org/2000/svg", tag), attributes, children) as SVGElement;

/** Replaces a container's content, keeping focus on the element with the same data-key. */
export function redraw(container: Element, ...nodes: Child[]) {
  const active = document.activeElement;
  const key = active && container.contains(active) ? active.getAttribute("data-key") : null;
  container.replaceChildren(...nodes.filter((node): node is Node | string => node !== null && node !== undefined && node !== false)
    .map(node => typeof node === "number" ? String(node) : node));
  if (key !== null) {
    const next = [...container.querySelectorAll("[data-key]")].find(node => node.getAttribute("data-key") === key);
    (next as HTMLElement | undefined)?.focus({ preventScroll: true });
  }
}

/** A row of buttons where one is pressed; arrows are left to the tab order. */
export function segmented<T extends string>(
  label: string, options: readonly (readonly [T, Child])[], chosen: T, choose: (value: T) => void,
) {
  return el("div", { class: "segmented", role: "group", "aria-label": label }, ...options.map(([value, content]) =>
    el("button", { type: "button", "aria-pressed": String(value === chosen), "data-key": `${label}:${value}`,
      on: { click: () => choose(value) } }, content)));
}
