/** Where does each trial's gain and its interval sit against no change? */
export interface GainInput {
	value: number;
	low: number;
	high: number;
}

export interface GainMark { x: number; low: number; high: number }

export interface GainsGeometry {
	/** The x of no change, the middle of the axis. */
	zero: number;
	/** The largest gain either way the axis holds. */
	reach: number;
	marks: (GainMark | null)[];
}

export function trialGains(gains: readonly (GainInput | null)[], width: number, pad: number): GainsGeometry {
	const reach = Math.max(0, ...gains.flatMap((gain) => gain === null ? [] : [Math.abs(gain.low), Math.abs(gain.high), Math.abs(gain.value)])) || 1;
	const zero = width / 2;
	const at = (value: number) => zero + (value / reach) * (zero - pad);
	return {
		zero, reach,
		marks: gains.map((gain) => gain === null ? null : { x: at(gain.value), low: at(gain.low), high: at(gain.high) })
	};
}
