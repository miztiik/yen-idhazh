/** Account for each recorded failure by rule, error code or missing reason. */
import type { Row } from '../data/ledger';
import { isDay } from '../data/slice-shapes';
import { daysInWindow, type TimeWindow } from '../charts/viewport';

export interface FailureRuleRow {
	readonly date: string;
	readonly stage: string;
	readonly outcome: string;
	readonly code: string | null;
	readonly failed_rule: string | null;
}

const CODE_LABELS: Readonly<Record<string, string>> = {
	not_attempted: 'Not attempted',
	robots_denied: 'Blocked by robots rules',
	robots_unreachable: 'Robots rules unavailable',
	blocked_address: 'Blocked address',
	http_client_error: 'HTTP client error',
	http_rate_limited: 'HTTP rate limit',
	http_server_error: 'HTTP server error',
	network_error: 'Network error',
	no_text: 'No text',
	no_title: 'No title',
	too_short: 'Too short',
	not_prose: 'Not prose',
	boilerplate: 'Boilerplate',
	contaminated: 'Mixed article text',
	paywalled: 'Paywall',
	unsupported_form: 'Unsupported form',
	model_unreachable: 'Model unreachable',
	model_refused: 'Model refused request',
	model_timed_out: 'Model timed out',
	context_exceeded: 'Context limit exceeded',
	output_truncated: 'Output truncated',
	labels_truncated: 'Labels truncated',
	bad_shape: 'Invalid reply shape',
	summary_too_short: 'Summary too short',
	length_out_of_range: 'Length out of range',
	copied_source: 'Copied source',
	leaked_address: 'Leaked address',
	shard_out_of_time: 'Shard ran out of time',
	unknown: 'Unknown error'
};

interface FailureReason {
	key: string;
	label: string;
	count: number;
	daily: number[];
	last: string;
}

export function failureRuleRows(rows: readonly Row[]): FailureRuleRow[] {
	return rows.map((row) => {
		const { date, stage, outcome, code, failed_rule } = row;
		if (typeof date !== 'string' || !isDay(date)) throw new Error('A failure rule row needs a UTC date.');
		if (typeof stage !== 'string' || typeof outcome !== 'string' || (code !== null && typeof code !== 'string')) {
			throw new Error('A failure rule row needs stage and outcome strings, and a code string or null.');
		}
		if (failed_rule !== null && typeof failed_rule !== 'string') {
			throw new Error('A failure rule row needs a failed_rule string or null.');
		}
		return { date, stage, outcome, code, failed_rule };
	});
}

export function failureRules(rows: readonly FailureRuleRow[], window: TimeWindow, stage: string) {
	const dates = daysInWindow(window);
	const slot = new Map(dates.map((date, index) => [date, index]));
	const own = rows.filter((row) => row.stage === stage && slot.has(row.date));
	const failed = own.filter((row) => row.outcome === 'failed');
	const held = new Map<string, FailureReason>();
	let unknown = 0;
	for (const row of failed) {
		const rule = row.failed_rule?.trim();
		const code = row.code?.trim();
		if (!rule && !code) {
			unknown += 1;
			continue;
		}
		const key = rule ? `rule:${rule}` : `code:${code}`;
		const label = rule ? `Rule: ${rule}` :
			`Error code: ${code && Object.hasOwn(CODE_LABELS, code) ? CODE_LABELS[code] : code}`;
		const reason = held.get(key) ?? { key, label, count: 0, daily: dates.map(() => 0), last: row.date };
		reason.count += 1;
		reason.daily[slot.get(row.date)!] += 1;
		if (row.date > reason.last) reason.last = row.date;
		held.set(key, reason);
	}
	return {
		dates, rows: own.length, failed: failed.length, unknown,
		reasons: [...held.values()]
	};
}
