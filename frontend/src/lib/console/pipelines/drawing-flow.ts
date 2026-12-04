/** Which recorded drawing counts can be compared on the same UTC days? */
import { PUBLISHED_TOKEN, type ChartToken } from '../../charts/theme';

export interface FlowDay {
	date?: string;
	reached: number | null;
	asked: number | null;
	drafted: number | null;
	published: number | null;
}

const STAGES = [
	{ key: 'reached', label: 'Reached', token: '--chart-flow-reached' },
	{ key: 'asked', label: 'Decisions received', token: '--chart-flow-decisions' },
	{ key: 'drafted', label: 'Drafted', token: '--chart-flow-drafted' },
	{ key: 'published', label: 'Published', token: PUBLISHED_TOKEN }
] as const satisfies readonly { key: Exclude<keyof FlowDay, 'date'>; label: string; token: ChartToken }[];

const LOSSES = ['Answered without a visual', 'No chart intent counted', 'Drafts minus published'];

export interface FlowStep {
	label: string;
	value: number;
	/** Whole percent of everything that reached chart drawing. */
	share: number;
	token: ChartToken;
	/** No branch for a zero loss or for the final stage. */
	lost: { label: string; value: number; share: number } | null;
}

export interface ChartFlow {
	empty: boolean;
	reason: string | null;
	steps: FlowStep[];
	completeDays: string[];
	completeCount: number;
	independent: { label: string; count: number | null; days: number }[];
}

function roundedSplit(parts: readonly number[], total: number) {
	const exact = parts.map((value) => value / total * 100);
	const shares = exact.map(Math.floor);
	const ranked = exact.map((value, index) => ({ index, fraction: value - shares[index] }))
		.sort((a, b) => b.fraction - a.fraction || a.index - b.index);
	const remaining = 100 - shares.reduce((sum, value) => sum + value, 0);
	for (const { index } of ranked.slice(0, remaining)) shares[index]++;
	return shares;
}

export function flowShare(value: number, share: number, total: number): string {
	if (value > 0 && share === 0) return 'under 1%';
	if (value < total && share === 100) return value / total > 0.99 ? 'over 99%' : 'under 100%';
	return `${share}%`;
}

export function chartFlow(days: readonly FlowDay[]): ChartFlow {
	const complete = days.filter((day) => STAGES.every(({ key }) => day[key] !== null));
	const coverage = {
		completeCount: complete.length,
		completeDays: complete.flatMap((day) => day.date === undefined ? [] : [day.date]),
		independent: STAGES.map(({ label, key }) => {
			const seen = days.flatMap((day) => day[key] === null ? [] : [day[key]]);
			return { label, count: seen.length ? seen.reduce((sum, value) => sum + value, 0) : null, days: seen.length };
		})
	};
	const total = STAGES.map((stage) => ({
		...stage,
		value: complete.reduce((sum, day) => sum + day[stage.key]!, 0)
	}));
	const reached = total[0].value;
	if (reached === 0) {
		return {
			empty: true,
			steps: [], ...coverage,
			reason: complete.length === 0 ? 'No selected day has all the recorded counts needed to draw the flow.'
				: 'No reach was recorded on days with all four counts, so there is no percentage to draw.'
		};
	}

	// A visual can have been drafted before the window opened. A negative loss
	// cannot describe that flow; the daily table still carries its real counts.
	const gained = total.findIndex((stage, i) => i > 0 && stage.value > total[i - 1].value);
	if (gained > 0) {
		return {
			empty: true,
			steps: [], ...coverage,
			reason:
				`This window counts more items at ${total[gained].label.toLowerCase()} than at ` +
				`${total[gained - 1].label.toLowerCase()}, so the counts are not one flow. A visual ` +
				'published inside the window can have been drafted before it opened. The table ' +
				'below holds the numbers.'
		};
	}

	const terminals = total.map((stage, index) => stage.value - (total[index + 1]?.value ?? 0));
	const shares = roundedSplit(terminals, reached);
	return {
		empty: false,
		reason: null, ...coverage,
		steps: total.map((stage, i) => {
			const dropped = i === total.length - 1 ? 0 : stage.value - total[i + 1].value;
			return {
				label: stage.label,
				value: stage.value,
				share: shares.slice(i).reduce((sum, share) => sum + share, 0),
				token: stage.token,
				lost: dropped > 0 ? { label: LOSSES[i], value: dropped, share: shares[i] } : null
			};
		})
	};
}
