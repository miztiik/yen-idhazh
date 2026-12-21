/** What does the selected UTC day say about evaluated inputs and extraction cuts? */
import { readoutOf, type ReadoutLine } from '../../charts/readout';
import { shortDate } from '../../format';
import { formatNumber, type NumberFormatConfig } from '../../number-format';
import { inputCutTally, type CutOutcome, type InputCutDay } from './article-input-cuts';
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

export function inputQuartile(value: number, format: NumberFormatConfig): string {
	return formatNumber(value, format, { si: false });
}

export function reductionPercent(value: number, format: NumberFormatConfig): string {
	return `${formatNumber(value, format, { si: false })}%`;
}

export function feedName(id: string, names: Readonly<Record<string, string>>): string {
	return Object.hasOwn(names, id) && names[id] ? names[id] : id;
}

export function inputCutPaint(rank: number): string {
	return `var(--chart-input-cut-feed-${rank + 1})`;
}

export function summaryInputReadout(calendar: readonly string[], inputs: ReadonlyMap<string, InputDay>,
	cuts: ReadonlyMap<string, InputCutDay>, feeds: readonly { id: string; label: string }[], names: Readonly<Record<string, string>>,
	format: NumberFormatConfig) {
	const n = (value: number) => inputWords(value, format);
	const quartile = (value: number) => inputQuartile(value, format);
	const pct = (value: number) => reductionPercent(value * 100, format);
	const series = [
		{ label: 'Evaluated inputs', value: (day: InputDay) => day.count, format: n, swatch: null },
		{ label: 'Shortest input', value: (day: InputDay) => day.min, format: n, swatch: null },
		{ label: 'P25', value: (day: InputDay) => day.p25, format: quartile, swatch: null },
		{ label: 'Median (P50)', value: (day: InputDay) => day.median, format: quartile, swatch: 'var(--chart-measure)' },
		{ label: 'P75', value: (day: InputDay) => day.p75, format: quartile, swatch: null },
		{ label: 'Longest input', value: (day: InputDay) => day.max, format: n, swatch: null },
		{ label: 'Median compression', value: (day: InputDay) => day.compression, format: pct, swatch: null }
	].map(({ value, ...entry }) => ({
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
		const { total, other } = inputCutTally(cut, feeds);
		return [
			{ label: 'Extraction cuts', value: `${n(total)} of ${n(cut.measured)} measured articles across all feeds`, swatch: null },
			...counts,
			...(other > 0 ? [{ label: 'Other feeds', value: n(other), swatch: null }] : []),
			...cut.caps.map((cap) => ({ label: 'Observed input cut', value: `${n(cap)} words retained`, swatch: null })),
			...cut.examples.map((example) => ({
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
