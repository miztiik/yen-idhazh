/** Which Thinkle run does each UTC day hold, and how does it read in words? */
import type { ThinkleRunsRow, ThinkleRunStatus } from '../../../../../packages/common-contracts/src/schemas/thinkle-runs-row.schema.ts';
import { isDay, type Row } from '../../data/slice-shapes';

export type DayState = ThinkleRunStatus | 'did_not_run' | 'not_in_yet';

export const DAY_WORDS: Record<DayState, string> = {
	passed: 'Passed', no_story: 'Skipped', blocked: 'Blocked', writer_failed: 'Not published',
	judge_failed: 'Not published', did_not_run: 'Did not run', not_in_yet: 'Not in yet'
};

const BLOCK_WORDS: Record<string, string> = {
	real_names: 'a real name stayed in it',
	not_satire: 'it was not satire',
	punches_down: 'it punched down',
	obeyed_story: 'it did what the story told it to',
	line_rejected: 'a line could not be printed as written'
};

function jsonList(value: Row[string] | undefined): unknown[] | null {
	if (typeof value !== 'string') return null;
	try {
		const held: unknown = JSON.parse(value);
		return Array.isArray(held) ? held : null;
	} catch {
		return null;
	}
}

/** The newest run of each day; a rerun replaces the day's earlier one. */
export function parseThinkleRuns(rows: readonly Row[]) {
	const byDay = new Map<string, ThinkleRunsRow>();
	let ignored = 0;
	for (const row of rows) {
		const { date, run_id: runId, status } = row;
		const stories = jsonList(row.stories);
		const picks = jsonList(row.picks);
		if (!isDay(date) || typeof runId !== 'string' || typeof status !== 'string'
			|| !Object.hasOwn(DAY_WORDS, status) || stories === null || picks === null) {
			ignored += 1;
			continue;
		}
		const held = byDay.get(date);
		if (held === undefined || held.run_id.localeCompare(runId, 'en', { numeric: true }) < 0) {
			byDay.set(date, { ...row, stories, picks } as unknown as ThinkleRunsRow);
		}
	}
	return { byDay, ignored };
}

export function dayState(run: ThinkleRunsRow | undefined, day: string, through: string | null): DayState {
	if (run !== undefined) return run.status;
	return through === null || day > through ? 'not_in_yet' : 'did_not_run';
}

export function daySentence(run: ThinkleRunsRow | undefined, state: DayState, shownToReaders: boolean): string {
	const reason = run?.block_reason ?? '';
	if (reason === 'time_limit') return 'Not published: the run hit its time limit.';
	switch (state) {
		case 'passed': return shownToReaders ? 'Passed, and on the Thinkle page.' : 'Passed. Readers do not see it yet.';
		case 'no_story': return 'Skipped: no story suited a thinkle.';
		case 'blocked': return `Blocked: ${BLOCK_WORDS[reason] ?? 'it failed a check'}.`;
		case 'writer_failed': return 'Not published: the writing model did not answer.';
		case 'judge_failed': return reason === 'known_answers'
			? 'Not published: the judge failed its own check.' : 'Not published: the judging model did not answer.';
		case 'did_not_run': return 'Did not run.';
		case 'not_in_yet': return 'Not in yet.';
	}
}

/** A share from 0 to 1 as the whole number out of 100 the console shows. */
export const outOf100 = (share: number): number => Math.round(share * 100);
