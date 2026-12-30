/** The speed tab: who is faster on one CPU, every reading by CPU, and what a reading costs. */
import { el, redraw, segmented } from "./build-elements";
import type { ReportContext, View } from "./declare-report-context";
import { tabClaims } from "./draw-claims";
import { createReadingSeconds, sharedCpu } from "./draw-reading-seconds";
import { createSpeedLead } from "./draw-speed-lead";
import { createSpeedSplit } from "./draw-speed-split";

export function createSpeedView(ctx: ReportContext, panel: HTMLElement): View {
  const [leadSlot, controls, dots, claims, costs] = [el("div"), el("div", { class: "toolbar" }), el("div"), el("div"), el("div")];
  panel.append(leadSlot, controls, dots, claims, costs);
  const lead = createSpeedLead(ctx, leadSlot);
  const strip = createReadingSeconds(ctx, dots);
  const split = createSpeedSplit(ctx, costs);
  return () => {
    const { page, view } = ctx;
    const chosen = page.arms.findIndex(arm => arm.id === view.get().arm);
    const arm = chosen >= 0 ? chosen : ctx.facts().primaryArm;
    const shared = sharedCpu(page.readings.filter(one => one.arm === arm));
    const only = view.get().cpu === "shared" ? shared : null;
    lead();
    redraw(claims, tabClaims(ctx, "speed"));
    redraw(controls,
      page.arms.length > 1 ? segmented("Prompt", page.arms.map((one, at) => [one.id, one.label] as const), page.arms[arm]!.id,
        value => view.set({ arm: value })) : null,
      shared ? segmented("CPUs", [["all", "All CPUs"], ["shared", `Shared CPU only (${shared})`]], view.get().cpu ?? "all",
        value => view.set({ cpu: value === "shared" ? "shared" : null })) : null);
    strip(arm, only);
    split(arm, only);
  };
}
