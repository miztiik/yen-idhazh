/** Which committed settings shape the canary day? */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { REPO } from './declare-canary-day';

export function readRepoJson(path: string): unknown {
	return JSON.parse(readFileSync(join(REPO, ...path.split('/')), 'utf8'));
}

const AppSettingsSchema = z.looseObject({
	evaluation: z.looseObject({
		band_high_min: z.number(), band_medium_min: z.number(),
		chunk_words: z.int(), chunk_overlap_words: z.int()
	}),
	visuals: z.looseObject({}),
	collect: z.looseObject({
		availability_strikes_before_rest: z.int(), reliability_floor: z.number(),
		source_yield_alarm_min_decisions: z.int()
	}),
	run: z.looseObject({ success_floor_pct: z.number() })
});

export type AppSettings = z.infer<typeof AppSettingsSchema>;

export function readAppSettings(): AppSettings {
	return AppSettingsSchema.parse(readRepoJson('config/idhazh.json'));
}

const RecipeSchema = z.looseObject({
	policy: z.looseObject({ use_title_vectors: z.boolean() }),
	group_identical_titles: z.boolean(),
	allow_undated_same_day: z.boolean(),
	window_hours: z.number()
});

/** The committed story-clustering recipe the cluster service names. */
export function readClusterRecipe(): z.infer<typeof RecipeSchema> {
	const { recipe_file } = z.looseObject({ recipe_file: z.string().startsWith('config/') })
		.parse(readRepoJson('config/cluster-stories/settings.json'));
	return RecipeSchema.parse(readRepoJson(recipe_file));
}
