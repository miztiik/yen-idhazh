/** Compute O(1) day-over-day movement and polarity verdict over an already-loaded daily series. */
import { movementVerdict, type MovementPolarity, type MovementVerdict } from '../charts/theme';

export interface DailySeriesPoint {
	readonly day: string;
	readonly value: number | null;
	/** Names a point that its day alone does not, such as one run of several. */
	readonly label?: string;
	/** Shorter name used when this point is compared with a later one on the same day. */
	readonly sameDayLabel?: string;
}

export type DeltaDirection = 'up' | 'down' | 'flat';

export interface DayDelta {
	readonly value: number | null;
	readonly previous: number | null;
	readonly deltaPct: number | null;
	readonly direction: DeltaDirection;
	readonly verdict: MovementVerdict;
	readonly currentDay: string | null;
	readonly previousDay: string | null;
}

function finiteOrNull(value: number | null | undefined): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Compare entry `index` against `index - 1` without extra queries or scanning. */
export function computeDayDelta(
	series: readonly DailySeriesPoint[],
	index: number,
	polarity: MovementPolarity
): DayDelta {
	if (!Number.isInteger(index) || index < 0 || index >= series.length) {
		return {
			value: null,
			previous: null,
			deltaPct: null,
			direction: 'flat',
			verdict: 'neutral',
			currentDay: null,
			previousDay: null
		};
	}

	const current = series[index]!;
	const prior = index > 0 ? series[index - 1]! : null;
	const value = finiteOrNull(current.value);
	const previous = prior === null ? null : finiteOrNull(prior.value);
	const currentDay = current.day;
	const previousDay = prior === null ? null : prior.day;

	if (value === null || previous === null) {
		return {
			value,
			previous,
			deltaPct: null,
			direction: 'flat',
			verdict: 'neutral',
			currentDay,
			previousDay
		};
	}

	const diff = value - previous;
	const rawPct = previous === 0 ? null : (diff / Math.abs(previous)) * 100;
	const deltaPct = Object.is(rawPct, -0) ? 0 : rawPct;
	const direction: DeltaDirection = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
	const verdict = movementVerdict(diff, polarity);

	return {
		value,
		previous,
		deltaPct,
		direction,
		verdict,
		currentDay,
		previousDay
	};
}
