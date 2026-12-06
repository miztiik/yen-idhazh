/** Size changes against the largest change and keep their exact facts beside them. */
import { max } from 'd3-array';
import { recordsOf, type ReadoutFacts } from '../readout';

interface TimingDate {
	date: string;
	label: string;
	settingsChange: boolean;
}

interface TimingCell {
	measured: boolean;
	change: number | null;
	facts: ReadoutFacts;
}

interface TimingBand {
	label: string;
	cells: readonly TimingCell[];
}

export function timingBubbles(dates: readonly TimingDate[], bands: readonly TimingBand[], extent: number) {
	if (!dates.length || !bands.length) return null;
	if (bands.some(({ cells }) => cells.length !== dates.length)) {
		throw new Error('Each timing band needs one reading or gap per date.');
	}
	const maximum = max(bands.flatMap(({ cells }) => cells.map(({ change }) => Math.abs(change ?? 0)))) ?? 0;
	const rows = bands.map(({ label, cells }, band) => ({
		label,
		marks: cells.map(({ measured, change }, day) => {
			const index = band * dates.length + day;
			if (!measured) return { index, state: 'missing' } as const;
			if (change === null) return { index, state: 'uncompared' } as const;
			if (change === 0) return { index, state: 'typical' } as const;
			const magnitude = Math.abs(change);
			return {
				index, state: change < 0 ? 'faster' as const : 'slower' as const,
				diameterShare: Math.sqrt(magnitude / maximum),
				colourShare: Math.min(1, magnitude / extent)
			};
		})
	}));
	return { dates, rows, records: recordsOf(bands.flatMap(({ cells }) => cells.map(({ facts }) => facts))) };
}

/** Balance chronological strips so a short last strip does not waste a row of labels. */
export function timingDateStrips(days: number, width: number, labelWidth: number, dayWidth: number) {
	if (days === 0) return [];
	const capacity = Math.max(1, Math.floor((width - labelWidth) / dayWidth));
	const count = Math.ceil(days / capacity);
	const perStrip = Math.ceil(days / count);
	return Array.from({ length: Math.ceil(days / perStrip) }, (_, strip) => {
		const start = strip * perStrip;
		return Array.from({ length: Math.min(days - start, perStrip) }, (_, index) => start + index);
	});
}
