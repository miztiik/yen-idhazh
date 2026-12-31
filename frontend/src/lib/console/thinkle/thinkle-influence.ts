/** Which factors does the model lean towards when it rates and picks, against chance? */
import type { ThinkleRunsRow, ThinkleStory } from '../../../../../packages/common-contracts/src/schemas/thinkle-runs-row.schema.ts';

export interface Share {
	/** Share of days the first pick had the trait, and the share blind picks would give. */
	readonly picked: number;
	readonly chance: number;
	/** Standard deviation of the picked share if every pick were blind. */
	readonly spread: number;
}

export interface FactorLean extends Share {
	readonly name: string;
	/** Mean model rating, 0 to 1, of the stories that have the factor, and of those that do not. */
	readonly ratingWith: number | null;
	readonly ratingWithout: number | null;
}

export interface Leans {
	/** Days the model picked; code's picks say nothing about the model. */
	readonly days: number;
	readonly factors: readonly FactorLean[];
	/** How often the first pick was the story shown first. */
	readonly shownFirst: Share;
}

const mean = (values: readonly number[]): number | null =>
	values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;

/** One entry a day: did the pick have the trait, and how likely was a blind pick to. */
function againstChance(days: readonly { had: boolean; chance: number }[]): Share {
	const variance = days.reduce((sum, day) => sum + day.chance * (1 - day.chance), 0);
	return {
		picked: mean(days.map((day) => Number(day.had))) ?? 0,
		chance: mean(days.map((day) => day.chance)) ?? 0,
		spread: days.length === 0 ? 0 : Math.sqrt(variance) / days.length
	};
}

/** A lean is named only when the picks stray further from chance than blind picks usually do. */
export function leanOf({ picked, chance, spread }: Share, z: number): 'towards' | 'away' | 'chance' {
	if (Math.abs(picked - chance) <= z * spread) return 'chance';
	return picked > chance ? 'towards' : 'away';
}

export function factorLeans(runs: readonly ThinkleRunsRow[], presentAt: number): Leans {
	const picked = runs.flatMap((run) => {
		const first = run.stories.find((story) => story.item_id === run.picks[0]);
		return run.pick_by === 'model' && first !== undefined ? [{ run, first }] : [];
	});
	const names = [...new Set(picked.flatMap(({ run }) => run.stories.flatMap((story) => story.factors.map((f) => f.name))))];
	const has = (story: ThinkleStory, name: string) =>
		(story.factors.find((factor) => factor.name === name)?.value ?? 0) >= presentAt;
	const ratings = (name: string, present: boolean) => mean(picked.flatMap(({ run }) => run.stories.flatMap((story) =>
		story.rating !== null && has(story, name) === present ? [story.rating] : [])));
	return {
		days: picked.length,
		factors: names.map((name) => ({
			name,
			ratingWith: ratings(name, true),
			ratingWithout: ratings(name, false),
			...againstChance(picked.map(({ run, first }) => ({
				had: has(first, name),
				chance: run.stories.filter((story) => has(story, name)).length / run.stories.length
			})))
		})),
		shownFirst: againstChance(picked.map(({ run, first }) =>
			({ had: first.shown_position === 1, chance: 1 / run.stories.length })))
	};
}
