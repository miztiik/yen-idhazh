/** Color a measured share from low (blue) to high (red), never a verdict. */
import type { ChartToken } from './theme';

const PALETTE = [
	'--chart-thermal-ice', '--chart-thermal-blue', '--chart-thermal-violet',
	'--chart-thermal-yellow', '--chart-run-warning', '--chart-run-failed'
] as const satisfies readonly ChartToken[];

export const THERMAL_STOPS = PALETTE.map((token, index) => ({
	share: index / (PALETTE.length - 1), paint: `var(${token})`
}));

function strip(direction: 'to right' | 'to left'): string {
	return `linear-gradient(${direction}, ${THERMAL_STOPS.map(({ share, paint }) => `${paint} ${100 * share}%`).join(', ')})`;
}

export const THERMAL_STRIP = strip('to right');
export const REVERSED_THERMAL_STRIP = strip('to left');

export function thermalPaint(share: number): string {
	if (!Number.isFinite(share)) throw new RangeError('A thermal color needs a finite share.');
	const clamped = Math.min(1, Math.max(0, share));
	const right = THERMAL_STOPS.findIndex((stop) => stop.share >= clamped);
	const stop = THERMAL_STOPS[right];
	if (right === 0 || stop.share === clamped) return stop.paint;
	const left = THERMAL_STOPS[right - 1];
	const weight = 100 * (stop.share - clamped) / (stop.share - left.share);
	return `color-mix(in srgb, ${left.paint} ${weight}%, ${stop.paint})`;
}
