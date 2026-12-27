/** What do reading and writing cost for the same recorded amount of work? */
import type { Row } from '../data/ledger';

/** The ledger reports milliseconds; the old throughput caller prints tokens a second. */
const MS_PER_SECOND = 1000;

function measured(value: string | undefined): number | null {
	if (value === undefined || value === '') return null;
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : null;
}

/** The existing server caller's two independent rates, including its absent-cache behavior. */
export function itemRates(row: Record<string, string>): {
	read: number | null;
	write: number | null;
} {
	const prefillMs = measured(row.prefill_ms);
	const decodeMs = measured(row.decode_ms);
	const prompt = measured(row.input_tokens);
	const written = measured(row.output_tokens);
	const evaluated = prompt === null ? null : prompt - (measured(row.cached_tokens) ?? 0);
	return {
		read:
			prefillMs !== null && prefillMs > 0 && evaluated !== null && evaluated > 0
				? evaluated / (prefillMs / MS_PER_SECOND)
				: null,
		write:
			decodeMs !== null && decodeMs > 0 && written !== null && written > 0
				? written / (decodeMs / MS_PER_SECOND)
				: null
	};
}

/** A typed door cell that was actually recorded; an empty string is not zero. */
export function finiteCell(value: Row[string] | undefined): number | null {
	if (typeof value !== 'number' && typeof value !== 'string') return null;
	if (typeof value === 'string' && value.trim() === '') return null;
	const number = Number(value);
	return Number.isFinite(number) ? number : null;
}

/** The same upper middle and percentile index as eval-instruments.at(), never interpolation. */
export function nearestRank(values: readonly number[], fraction: number): number | null {
	if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
		throw new Error('percentile fraction must be between zero and one');
	}
	if (values.some((value) => !Number.isFinite(value))) throw new Error('percentile holds a non-finite value');
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))];
}

export interface QualifiedWork {
	readonly freshInput: number;
	readonly output: number;
	readonly readMsPerToken: number;
	readonly writeMsPerToken: number;
}

/** Unlike legacy itemRates, comparable work requires all five instrument cells. */
export function qualifyingWork(row: Row): QualifiedWork | null {
	const prefill = finiteCell(row.prefill_ms);
	const input = finiteCell(row.input_tokens);
	const cached = finiteCell(row.cached_tokens);
	const decode = finiteCell(row.decode_ms);
	const output = finiteCell(row.output_tokens);
	if (prefill === null || input === null || cached === null || decode === null || output === null ||
		prefill < 0 || decode < 0 || cached < 0 || input - cached <= 0 || output <= 0) return null;
	const freshInput = input - cached;
	return { freshInput, output, readMsPerToken: prefill / freshInput, writeMsPerToken: decode / output };
}
