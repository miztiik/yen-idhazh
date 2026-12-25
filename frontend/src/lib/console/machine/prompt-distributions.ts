/** Calculate distributions from paired call samples in the exact selected run or UTC day. */
import { quantileSorted } from 'd3-array';
import type { Row } from '../../data/ledger';
import { finiteCell } from '../rates';
import { promptReusePairs, type CallKind } from './prompt-reuse';
import { recordedPromptCapacity } from './summary-context';

export interface CandleValues { min: number; low: number; mid: number; high: number; max: number }

/** The smallest reading at or above the given share of an ascending list. */
const ranked = (sorted: readonly number[], share: number) => sorted[Math.ceil(share * sorted.length) - 1];

export function promptDistributions(rows: readonly Row[]) {
	const cohorts = new Map<number, number[]>();
	let peak: { capacity: number; used: number; share: number } | null = null;
	for (const row of rows) {
		const used = finiteCell(row.summary_input_tokens);
		const capacity = recordedPromptCapacity(row);
		if (used === null || used <= 0 || capacity === null) continue;
		const samples = cohorts.get(capacity) ?? [];
		samples.push(used);
		cohorts.set(capacity, samples);
		const share = used / capacity;
		if (peak === null || share > peak.share || (share === peak.share && used > peak.used)) peak = { capacity, used, share };
	}
	const slots = [...cohorts].sort(([a], [b]) => a - b).map(([capacity, samples]) => {
		samples.sort((a, b) => a - b);
		return {
			capacity, count: samples.length,
			values: { min: samples[0], low: ranked(samples, 0.9), mid: ranked(samples, 0.95), high: ranked(samples, 0.99), max: samples[samples.length - 1] }
		};
	});
	const every = [...cohorts.values()].flat().sort((a, b) => a - b);
	// The slot with the least room is the one a longer prompt overflows first, whatever its share.
	const tightest = slots.reduce<(typeof slots)[number] | null>((best, slot) =>
		best === null || slot.capacity - slot.values.max < best.capacity - best.values.max ? slot : best, null);
	return { slots, peak, tightest, p90: every.length === 0 ? null : ranked(every, 0.9), longest: every.at(-1) ?? null };
}

export function cacheDistribution(rows: readonly Row[], kind: CallKind) {
	const shares: number[] = [];
	let input = 0, cached = 0;
	for (const row of rows) {
		for (const pair of promptReusePairs(row, kind)) {
			input += pair.input;
			cached += pair.cached;
			shares.push(100 * pair.cached / pair.input);
		}
	}
	if (shares.length === 0) return null;
	shares.sort((a, b) => a - b);
	return {
		input, cached, pooled: 100 * cached / input, calls: shares.length,
		values: { min: shares[0], low: quantileSorted(shares, 0.25)!, mid: quantileSorted(shares, 0.5)!,
			high: quantileSorted(shares, 0.75)!, max: shares[shares.length - 1] }
	};
}
