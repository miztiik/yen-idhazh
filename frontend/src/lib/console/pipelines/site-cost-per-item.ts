/** Published payload bytes per article require two measured manifest sizes. */
import { siteCost, type PayloadSizeReading } from '../../charts/glance';
import type { RunSummary } from '../../server/payload';
import { daysInWindow, type TimeWindow } from '../../charts/viewport';
export function newestSize(manifests: readonly RunSummary[]): PayloadSizeReading | null {
	let latest: PayloadSizeReading | null = null;
	for (const { siteBytes, siteMeasuredAt } of manifests) {
		if (siteBytes === null || siteMeasuredAt == null) continue;
		if (latest === null || siteMeasuredAt > latest.measuredAt) {
			latest = { bytes: siteBytes, measuredAt: siteMeasuredAt };
		}
	}
	return latest;
}

export function siteCostPoints(cost: ReturnType<typeof siteCost>, window: TimeWindow) {
	const measured = new Map(cost.days.map((day) => [day.date, day.bytesPerItem]));
	return daysInWindow(window).map((date) => {
		const value = measured.get(date);
		return { date, value: value === undefined || value < 0 ? null : value };
	});
}
