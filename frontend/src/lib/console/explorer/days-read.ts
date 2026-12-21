/** Explain why earlier days of a Data explorer ledger could not contribute to the answer. */
import { shortDate } from '../../format';
import type { CutDays, DateStamp } from '../../data/slice-shapes';

/** Name the compact record's first day without claiming earlier days were empty. */
export function describeCutDays({ ledger, before }: CutDays, lastDay: DateStamp): string {
	const sentence = `Days of the ${ledger} record before ${shortDate(before)} are not available in this compact record`;
	return before > lastDay ? `${sentence}, so nothing from that record is in this answer.` : `${sentence}.`;
}
