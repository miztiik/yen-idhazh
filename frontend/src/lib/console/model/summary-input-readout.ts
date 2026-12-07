/** What does the selected UTC day say about evaluated inputs and extraction cuts? */
import { readoutOf, type ReadoutLine } from '../../charts/readout';
import { shortDate } from '../../format';
import { formatNumber, type NumberFormatConfig } from '../../number-format';
import type { CutOutcome, InputCutDay } from './article-input-cuts';
import type { InputDay } from './summary-input-days';

const OUTCOME: Record<CutOutcome, string> = {
	summarized: 'Summary produced',
	context_exceeded: 'No summary: server rejected the request as too long',
	no_summary: 'No summary: summarization failed',
	not_recorded: 'Summary outcome not recorded'
};

export function inputWords(value: number, format: NumberFormatConfig): string {
	return formatNumber(value, format, { exact: true, si: false });
}

export function feedName(id: string, names: Readonly<Record<string, string>>): string {
	return Object.hasOwn(names, id) && names[id] ? names[id] : id;
}

export function inputCutPaint(rank: number): string {
	return `var(--chart-input-cut-feed-${rank + 1})`;
}

export function summaryInputReadout(calendar: readonly string[], inputs: ReadonlyMap<string, InputDay>,
	cuts: ReadonlyMap<string, InputCutDay>, feeds: readonly { id: string; label: string }[], names: Readonly<Record<string, string>>,
	format: NumberFormatConfig, compact = false) {
	const n = (value: number) => inputWords(value, format);
	const quartile = (value: number) => formatNumber(value, format, { si: false });
	const pct = (value: number) => `${formatNumber(value * 100, format, { si: false })}%`;
	const series = [
		{ label: 'Evaluated inputs', value: (day: InputDay) => day.count, format: n, swatch: null },
		{ label: 'Shortest input', value: (day: InputDay) => day.min, format: n, swatch: null },
		{ label: 'P25', value: (day: InputDay) => day.p25, format: quartile, swatch: null },
		{ label: 'Median (P50)', value: (day: InputDay) => day.median, format: quartile, swatch: 'var(--chart-measure)' },
		{ label: 'P75', value: (day: InputDay) => day.p75, format: quartile, swatch: null },
		{ label: 'Longest input', value: (day: InputDay) => day.max, format: n, swatch: null },
		{ label: 'Median compression', value: (day: InputDay) => day.compression, format: pct, swatch: null }
	].filter((entry) => !compact || ['Longest input', 'Median compression'].includes(entry.label)).map(({ value, ...entry }) => ({
		...entry, values: calendar.map((date) => {
			const day = inputs.get(date);
			return day === undefined ? null : value(day);
		})
	}));
	const lines = calendar.map((date): ReadoutLine[] => {
		const cut = cuts.get(date);
		if (!cut) return [{ label: 'Extraction cuts', value: 'No article record', swatch: null }];
		if (!cut.measured) return [{ label: 'Extraction cuts', value: 'Input lengths not measured', swatch: null }];
		const counts = feeds.flatMap(({ id, label }, rank) => {
			const count = cut.counts.get(id) ?? 0;
			return count === 0 ? [] : [{ label, value: n(count), swatch: inputCutPaint(rank) }];
		});
		const total = [...cut.counts.values()].reduce((sum, count) => sum + count, 0);
		return [
			{ label: 'Extraction cuts', value: `${n(total)} of ${n(cut.measured)} measured articles across all feeds`, swatch: null },
			...(compact ? [] : counts),
			...cut.caps.map((cap) => ({ label: 'Observed input cut', value: `${n(cap)} words retained`, swatch: null })),
			...(compact ? cut.examples.slice(0, 2) : cut.examples).map((example) => ({
				label: feedName(example.id, names),
				value: `${n(example.before)} -> ${n(example.after)} words (${n(example.removed)} removed). ${OUTCOME[example.outcome]}.`,
				swatch: null
			}))
		];
	});
	const latest = calendar.findLastIndex((date) => inputs.has(date));
	return readoutOf({
		type: 'dateSeries',
		columns: calendar.map((date) => `${shortDate(date)} UTC`),
		series,
		events: { lines },
		notMeasured: 'No evaluated inputs.',
		resting: latest < 0 ? 'last' : latest
	});
}
