/** What do a hover line and a headline say about a reading far from its baseline? */
import { formatNumber, type NumberFormatConfig } from '../../number-format';
import type { ReadoutLine } from '../readout';
import type { MovementPolarity } from '../theme';
import { deviationPaint, type DeviationSide } from './draw-mark';
import type { Baseline } from './find-deviations';

export function deviationReadout(found: Baseline | null, noun: string, format: NumberFormatConfig,
	polarity?: MovementPolarity): ReadoutLine[] {
	if (found === null || found.side === null) return [];
	const distance = found.z === null ? ''
		: `${found.z > 0 ? '+' : ''}${formatNumber(found.z, format, { si: false })} SD `;
	const exact = (value: number) => formatNumber(value, format, { exact: true });
	return [{
		label: found.side === 'high' ? 'Above baseline' : 'Below baseline',
		value: `${distance}vs ${found.priorCount}-${noun} mean (${exact(found.mean)} \u00b1 ${exact(found.stddev)})`,
		swatch: null, deviation: { side: found.side, paint: deviationPaint(found.side, polarity) }
	}];
}

/** The chip beside a headline whose reading sits outside its baseline. */
export function deviationChip(found: Baseline | null, multiplier: number): { side: DeviationSide; label: string } | null {
	return found?.side ? { side: found.side, label: `> ${multiplier} SD` } : null;
}
