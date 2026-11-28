/** One private day record drives the drawing rule, flow and daily evidence. */
import { daysInWindow, type TimeWindow } from '../../charts/viewport';
import { DRAWABLE } from '../../payload/drawing';
import type { ChartTypeTotals } from './visual-attempts';

export { chartRule, minutesText, coverageText } from '../../charts/glance';
export { chartFlow, flowShare } from './drawing-flow';

export function visualsPublished(days: readonly { published: number }[]): number {
	return days.reduce((total, day) => total + day.published, 0);
}

export interface ChartTypeDay {
	date: string;
	proposed: ChartTypeTotals | null;
	saved: ChartTypeTotals | null;
	published: ChartTypeTotals | null;
}

export const TYPE_STAGES = ['proposed', 'saved', 'published'] as const;
export const TYPE_STAGE_LABELS = { proposed: 'Proposed', saved: 'Saved by worker', published: 'Published' } as const;
export type TypeStage = typeof TYPE_STAGES[number];

export function chartTypeHistory(days: readonly ChartTypeDay[], window: TimeWindow) {
	const byDate = new Map(days.map((day) => [day.date, day]));
	const selected = daysInWindow(window);
	const rows = selected.map((date) => byDate.get(date));
	const extra = rows.flatMap((day) => TYPE_STAGES.flatMap((stage) => Object.keys(day?.[stage] ?? {}))).sort();
	const types = [...new Set<string>([...DRAWABLE, ...extra])].map((type) => {
		const stageOf = (stage: TypeStage) => {
			const points = selected.map((date, index) => {
				const counts = rows[index]?.[stage];
				return { date, value: counts ? counts[type] ?? 0 : null };
			});
			const known = points.flatMap(({ value }) => value === null ? [] : [value]);
			return {
				points,
				days: known.length,
				count: known.length ? known.reduce((sum, count) => sum + count, 0) : null,
				peak: Math.max(0, ...known)
			};
		};
		return {
			type, proposed: stageOf('proposed'), saved: stageOf('saved'), published: stageOf('published')
		};
	});
	return { dates: selected, types };
}

export type ChartTypeHistory = ReturnType<typeof chartTypeHistory>;
