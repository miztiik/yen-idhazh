/** Calculate distributions from paired call samples in the exact selected run or UTC day. */
import { quantileSorted } from 'd3-array';
import type { Row } from '../../data/ledger';
import { finiteCell } from '../rates';
import { promptReusePairs, type CallKind } from './prompt-reuse';
import { recordedPromptCapacity } from './summary-context';

export interface CandleValues { min: number; low: number; mid: number; high: number; max: number }

export function promptDistributions(rows: readonly Row[]) {
	const cohorts = new Map<number, number[]>();
	let recorded = 0, measured = 0;
	let peak: { capacity: number; used: number; share: number } | null = null;
	for (const row of rows) {
		const used = finiteCell(row.summary_input_tokens);
		if (used === null || used <= 0) continue;
		recorded++;
		const capacity = recordedPromptCapacity(row);
		if (capacity === null) continue;
		const samples = cohorts.get(capacity) ?? [];
		samples.push(used);
		cohorts.set(capacity, samples);
		const share = used / capacity;
		if (peak === null || share > peak.share || (share === peak.share && used > peak.used)) peak = { capacity, used, share };
		measured++;
	}
	const slots = [...cohorts].sort(([a], [b]) => a - b).map(([capacity, samples]) => {
		samples.sort((a, b) => a - b);
		const at = (share: number) => samples[Math.ceil(share * samples.length) - 1];
		return {
			capacity, count: samples.length,
			values: { min: samples[0], low: at(0.9), mid: at(0.95), high: at(0.99), max: samples[samples.length - 1] }
		};
	});
	return { recorded, measured, slots, peak };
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
