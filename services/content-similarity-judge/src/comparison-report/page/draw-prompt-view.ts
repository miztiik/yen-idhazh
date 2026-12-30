/** The prompts tab: what the new prompt changed, then the prompts themselves. */
import { el, redraw } from "./build-elements";
import type { ReportContext, View } from "./declare-report-context";
import { tabClaims } from "./draw-claims";
import { createPromptChanges } from "./draw-prompt-changes";
import { createPromptTexts } from "./draw-prompt-texts";

export function createPromptView(ctx: ReportContext, panel: HTMLElement): View {
  const chartSlot = el("div");
  const claims = el("div");
  panel.append(chartSlot, claims);
  const changes = createPromptChanges(ctx, chartSlot);
  createPromptTexts(ctx, panel);
  return () => {
    redraw(claims, tabClaims(ctx, "prompts"));
    changes();
  };
}
