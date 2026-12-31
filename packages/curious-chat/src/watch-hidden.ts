/** How long was the page hidden while something ran? */
export interface HideablePage {
  readonly visibilityState: string;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

/**
 * Starts counting; the returned call stops counting and says how many milliseconds the page was hidden:
 * behind another tab, minimised, or the screen locked.
 */
export function watchHidden(page: HideablePage, now = () => performance.now()): () => number {
  let since = page.visibilityState === "hidden" ? now() : null;
  let hidden = 0;
  const seen = () => {
    if (page.visibilityState === "hidden") {
      since ??= now();
    } else if (since !== null) {
      hidden += now() - since;
      since = null;
    }
  };
  page.addEventListener("visibilitychange", seen);
  return () => {
    page.removeEventListener("visibilitychange", seen);
    return Math.round(hidden + (since === null ? 0 : now() - since));
  };
}
