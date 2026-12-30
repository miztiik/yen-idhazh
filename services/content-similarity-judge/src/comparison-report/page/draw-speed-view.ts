/** The speed tab: seconds per reading by CPU, and what a reading costs. */
import { el, redraw, segmented } from "./build-elements";
import type { ReportContext, View } from "./declare-report-context";
import { tabClaims } from "./draw-claims";
import { createReadingSeconds, sharedCpu } from "./draw-reading-seconds";
import { createSpeedSplit } from "./draw-speed-split";

export function createSpeedView(ctx: ReportContext, panel: HTMLElement): View {
  const claims = el("div");
  const controls = el("div", { class: "toolbar" });
  panel.append(claims, controls);
  const strip = createReadingSeconds(ctx, panel);
  const split = createSpeedSplit(ctx, panel);
  return () => {
    const { page, view } = ctx;
    const chosen = page.arms.findIndex(arm => arm.id === view.get().arm);
    const arm = chosen >= 0 ? chosen : ctx.facts().primaryArm;
    const shared = sharedCpu(page.readings.filter(one => one.arm === arm));
    const only = view.get().cpu === "shared" ? shared : null;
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
