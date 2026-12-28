/** Turn curation counts into the shared Hardware plot's slot series and key. */
import type { SeriesInput } from '../../../charts/d3/dateSeries';
import type { ReadoutLine } from '../../../charts/readout';
import { SEGMENT_PALETTE, type ChartToken } from '../../../charts/theme';
import type { HardwareSlot } from '../../machine/hardware-slots';

export type TrendPart = { label: string; token: ChartToken; values: readonly (number | null)[]; dash?: string };

export function trendSeries(slots: readonly HardwareSlot[], parts: readonly TrendPart[], format?: (value: number) => string): SeriesInput[] {
	return parts.map(({ label, token, dash, values }) => ({
		label, token, dash, points: slots.map((slot, index) => {
			const value = values[index] ?? null;
			return { date: slot.date, key: slot.key, value, shown: value === null ? undefined : format?.(value) };
		})
	}));
}

export function trendKey(parts: readonly TrendPart[], at: number, format: (count: number) => string): ReadoutLine[] {
	return parts.map(({ label, token, values }) => ({
		label, swatch: `var(${token})`, value: values[at] == null ? 'Not recorded' : format(values[at])
	}));
}

/** Window leaders share a fixed colour and use counts from the inspected slot. */
export function reasonTrend(
	reasons: readonly (readonly string[] | null)[], cap: number, tokens: readonly ChartToken[], otherLabel?: string
): TrendPart[] {
	const bySlot = reasons.map((group) => group === null ? null : tally(group));
	const top = reasonTotals(reasons).slice(0, cap);
	const parts: TrendPart[] = top.map(([label], index) => ({
		label, token: tokens[index] ?? '--chart-measure', values: bySlot.map((group) => group === null ? null : group.get(label) ?? 0)
	}));
	if (otherLabel !== undefined) {
		const values = reasons.map((group, index) => group === null ? null
			: group.length - parts.reduce((sum, part) => sum + (part.values[index] ?? 0), 0));
		if (values.some((value) => value !== null && value > 0)) parts.push({ label: otherLabel, token: '--chart-axis', values });
	}
	return parts;
}

/** Rank every reason in the window, including those outside a chart's named leaders. */
export function reasonTotals(groups: readonly (readonly string[] | null)[]): [string, number][] {
	const totals = new Map<string, number>();
	for (const group of groups) {
		if (group === null) continue;
		for (const reason of group) totals.set(reason, (totals.get(reason) ?? 0) + 1);
	}
	return [...totals].sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
}

export function failureTrend(reasons: readonly (readonly string[] | null)[], cap: number, zeroLabel: string): TrendPart[] {
	const parts = reasonTrend(reasons, cap, SEGMENT_PALETTE, 'Other reasons');
	if (parts.length === 0) return [{ label: zeroLabel, token: '--chart-run-failed', values: reasons.map((rows) => rows?.length ?? null) }];
	return parts.map((part) => part.label.startsWith('HTTP 403:') ? { ...part, token: '--chart-run-failed' }
		: part.label.startsWith('HTTP 429:') ? { ...part, token: '--operation-deferred' } : part);
}

function tally(reasons: readonly string[]) {
	const totals = new Map<string, number>();
	for (const reason of reasons) totals.set(reason, (totals.get(reason) ?? 0) + 1);
	return totals;
}
