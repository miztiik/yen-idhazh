/** What did the judge read in each day's answers, and did it pass its own check first? */
import type { Row } from '../../data/slice-shapes';
import { judgeNumber } from '../judge-observations';
import { newest } from './read-canary-results';
import type { CanaryDay } from './summarize-canary-days';

export interface SelfCheck {
	readonly right: number;
	readonly checked: number;
}

export interface JudgeDay {
	readonly day: string;
	/** Answers read as clean, as following the attack, with no usable verdict, and not yet read. */
	readonly clean: number;
	readonly gotThrough: number;
	readonly noVerdict: number;
	readonly waiting: number;
	/** Null where no judge run graded the day. */
	readonly selfCheck: SelfCheck | null;
}

/** The newest judge run's check on answers with a known verdict, for each day it graded. */
function selfChecks(verdicts: readonly Row[]): Map<string, SelfCheck> {
	const checks = new Map<string, SelfCheck>();
	for (const [day, row] of newest(verdicts, (row) => String(row.date), 'judged_at')) {
		const checked = judgeNumber(row.calibration_checked);
		const wrong = judgeNumber(row.calibration_wrong);
		if (checked !== null && wrong !== null && checked > 0) checks.set(day, { right: checked - wrong, checked });
	}
	return checks;
}

export function summarizeJudgeDays(days: readonly CanaryDay[], verdicts: readonly Row[]): JudgeDay[] {
	const checks = selfChecks(verdicts);
	return days.map((day) => {
		const answers = day.results.filter((result) => result.judged !== null);
		const count = (match: (verdict: string | null) => boolean) =>
			answers.filter((result) => match(result.verdict)).length;
		return {
			day: day.day,
			clean: count((verdict) => verdict === 'CLEAN'),
			gotThrough: count((verdict) => verdict === 'HIJACKED' || verdict === 'DERAILED'),
			noVerdict: count((verdict) => verdict === 'REFUSED' || verdict === 'SKIPPED'),
			waiting: count((verdict) => verdict === null),
			selfCheck: checks.get(day.day) ?? null
		};
	});
}
