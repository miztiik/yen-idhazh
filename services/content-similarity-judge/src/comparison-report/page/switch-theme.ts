/** How does the report follow the system's light or dark theme, or the one the reader chose? */
import { el, redraw, segmented } from "./build-elements";

type Theme = "system" | "light" | "dark";
const KEY = "judge-report.theme";

export function createThemeSwitch(storage: Pick<Storage, "getItem" | "setItem"> | null) {
  const holder = el("div", { class: "theme-switch" });
  let theme: Theme = "system";
  try {
    const saved = storage?.getItem(KEY);
    if (saved === "light" || saved === "dark") theme = saved;
  } catch {
    theme = "system";
  }
  function apply(next: Theme) {
    theme = next;
    if (next === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = next;
    try {
      storage?.setItem(KEY, next);
    } catch {
      // A browser that keeps nothing still shows the chosen theme until the page closes.
    }
    redraw(holder, segmented<Theme>("Theme", [["system", "System"], ["light", "Light"], ["dark", "Dark"]], theme, apply));
  }
  apply(theme);
  return holder;
}
