/** One row per canary pair: the answer it got each day, hatched where that differs from the saved key. */
import type { ModelRule } from '../../../lib/charts/d3/model-rule';
import type { StatusBlockStyle } from '../../../lib/charts/d3/status-block-style';
import {
	CANARY_BANDS, CANARY_CATEGORIES, type CanaryDay, type CanaryReading
} from '../../../lib/console/judge-canaries';
import type { Verdict } from '../../../lib/console/judge-observations';
import { OUTCOME_STYLE } from './judge-trial-style';

export const CANARY_STYLE = {
	YES: OUTCOME_STYLE.yes,
	UNCLEAR: OUTCOME_STYLE.unclear,
	NO: OUTCOME_STYLE.no,
	changed: { ...OUTCOME_STYLE.split, label: 'Changed on reversal' },
	invalid: { ...OUTCOME_STYLE.refused, label: 'Invalid reply' },
	missing: { ...OUTCOME_STYLE.missing, label: 'No reply' }
} as const;

function answerText({ band, outcome, expected, original, reversed }: CanaryReading['items'][number]): string {
	if (outcome === 'Matched') return band;
	if (band === 'changed') return `${original} then ${reversed}, expected ${expected}`;
	return `${band === 'invalid' || band === 'missing' ? CANARY_STYLE[band].label : band}, expected ${expected}`;
}

export function judgeCanaryGrid(days: readonly CanaryDay[], noteFor: (date: string) => string) {
	const saved = days.map(({ record }) => record?.keyState === 'saved' ? record : null);
	const absent = days.map(({ date, record }) => record === null ? noteFor(date) : 'No saved key');
	// The newest day that names a pair decides its group.
	const expected = new Map<string, Verdict>(saved.flatMap((record) => record?.items ?? [])
		.flatMap((item) => item.expected === null ? [] : [[item.id, item.expected] as const]));
	const rank = (verdict: Verdict) => CANARY_CATEGORIES.findIndex((category) => category.expected === verdict);
	const pairs = [...expected].sort(([a, x], [b, y]) => rank(x) - rank(y) || a.localeCompare(b));
	const matched = {
		name: 'Matched', dividerBelow: true,
		cells: saved.map((record, day) => {
			if (record === null) return { draw: false, text: absent[day]! };
			const count = record.items.filter(({ outcome }) => outcome === 'Matched').length;
			return { figure: { text: String(count), alarm: false }, text: `${count} of ${record.items.length}` };
		})
	};
	const rows = pairs.map(([id, verdict], row) => ({
		name: `${id} (${verdict})`,
		dividerBelow: row + 1 < pairs.length && pairs[row + 1]![1] !== verdict,
		cells: saved.map((record, day) => {
			const item = record?.items.find((one) => one.id === id);
			if (item === undefined) return { draw: false, text: record === null ? absent[day]! : 'Not in this set' };
			const mark: StatusBlockStyle = {
				fill: `var(${CANARY_STYLE[item.band].token})`,
				pattern: item.band === 'missing' ? 'outline' : item.outcome === 'Matched' ? 'solid' : 'stripe-diagonal'
			};
			return { marks: [mark], text: answerText(item), completionSwatch: mark.fill };
		})
	}));
	const rule: ModelRule = { note: null, changes: days.flatMap(({ date, record, setChanged }) =>
		setChanged && record?.setVersion ? [{ date, kind: 'checker' as const, words: `Canary set ${record.setVersion}` }] : []) };
	const seen = new Set(saved.flatMap((record) => record?.items.map(({ band }) => band) ?? []));
	return { lanes: [matched, ...rows], rule, bands: CANARY_BANDS.filter((band) => seen.has(band)) };
}
