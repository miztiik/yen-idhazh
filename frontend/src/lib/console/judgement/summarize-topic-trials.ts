/** Which grouping settings were tried on the topic tree, what did each gain, and which were kept? */
import type { Row } from '../../data/ledger';
import type { TreeTrialStatus } from '../../../../../packages/common-contracts/src/schemas/tree-setting-trials-row.schema.ts';
import { compareRuns } from '../queries/shared';

export interface TopicTrial {
	id: string;
	level: string;
	date: string;
	/** The overrides in words, such as `hdbscan min cluster size 20`. */
	words: string;
	status: TreeTrialStatus;
	gain: { value: number; low: number; high: number } | null;
	/** Set only where the whole interval sits on one side of no change. */
	direction: 'better' | 'worse' | null;
}

export const TRIAL_WORDS: Record<TreeTrialStatus, string> = {
	active: 'Accepted', held: 'Not shown', tried: 'Waiting for the judge', rolled_back: 'Rolled back'
};

/** The last two keys of each override name it: `tree founder floor 0.77`. */
export function settingWords(setting: string): string {
	const words: string[] = [];
	const visit = (value: unknown, path: readonly string[]) => {
		if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
			for (const [key, child] of Object.entries(value)) visit(child, [...path, key]);
			return;
		}
		words.push(`${path.slice(-2).join(' ').replaceAll('_', ' ')} ${JSON.stringify(value)}`);
	};
	try {
		visit(JSON.parse(setting), []);
	} catch {
		return setting;
	}
	return words.join(', ');
}

const newerFirst = (a: Row, b: Row) => String(b.date).localeCompare(String(a.date)) || compareRuns(b.run_id, a.run_id);

/** The nightly run files the setting in force again so it stays in its lookback; that repeats an adoption. */
const isCarried = (row: Row) => String(row.reason).startsWith('carried:');

/** Each trial's newest state, newest first. */
function latestStates(rows: readonly Row[]): Row[] {
	const states = new Map<string, Row>();
	for (const row of rows.filter((one) => !isCarried(one)).sort(newerFirst)) {
		const id = String(row.trial_id);
		if (!states.has(id)) states.set(id, row);
	}
	return [...states.values()];
}

const numbers = (row: Row) => [row.gain, row.gain_low, row.gain_high].every((value) => typeof value === 'number');

function trialOf(row: Row): TopicTrial {
	const gain = numbers(row)
		? { value: row.gain as number, low: row.gain_low as number, high: row.gain_high as number } : null;
	return {
		id: String(row.trial_id), level: String(row.level), date: String(row.date),
		words: settingWords(String(row.setting)), status: row.status as TreeTrialStatus, gain,
		direction: gain === null ? null : gain.low > 0 ? 'better' : gain.high < 0 ? 'worse' : null
	};
}

export function latestTrials(rows: readonly Row[], limit: number): TopicTrial[] {
	return latestStates(rows).slice(0, limit).map(trialOf);
}

/** The days a setting of this level was adopted, for the marks on its climb trend. */
export function keptTrialDays(rows: readonly Row[], level: string, calendar: readonly string[]): { date: string; words: string }[] {
	const kept = new Map<string, string[]>();
	for (const row of rows) {
		if (isCarried(row) || row.level !== level || row.status !== 'active' || !calendar.includes(String(row.date))) continue;
		const words = settingWords(String(row.setting));
		const held = kept.get(String(row.date)) ?? [];
		if (!held.includes(words)) kept.set(String(row.date), [...held, words]);
	}
	return [...kept].sort(([a], [b]) => a.localeCompare(b)).map(([date, words]) => ({ date, words: words.join('; ') }));
}
