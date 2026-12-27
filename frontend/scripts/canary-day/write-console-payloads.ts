/** Which console band does the fixture's filed evidence give? */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { publishedWindowDays } from '../published-ledgers.mjs';
import { DATE, YESTERDAY } from './declare-canary-day';
import { readAppSettings } from './read-canary-settings';
import { DIGEST_FIXTURE, askProgram } from './run-canary-programs';

const SourceViewSchema = z.looseObject({
	sources: z.array(z.looseObject({
		retired: z.boolean(), reliability_articles: z.number(), reliability: z.number(),
		publications: z.number(), source_failures: z.number()
	}))
});

/** The band the publisher projects for a real day. Returns one only when the band's bytes change. */
export function writeConsolePayloads(digest: string, state: string): number {
	const settings = readAppSettings();
	const view = SourceViewSchema.parse(JSON.parse(readFileSync(join(dirname(digest), 'source-health.json'), 'utf8')));
	return askProgram<number>(DIGEST_FIXTURE, ['write-console-band', digest, state], {
		today: DATE,
		generatedAt: `${DATE}T06:20:00Z`,
		feedRawDays: [YESTERDAY, DATE].filter((day) => {
			const folder = join(state, 'raw', 'feed-health', ...day.split('-'));
			return existsSync(folder) && statSync(folder).isDirectory();
		}),
		windowDays: publishedWindowDays(),
		successFloorPct: settings.run.success_floor_pct,
		quarantineAfter: settings.collect.availability_strikes_before_rest,
		reliabilityFloor: settings.collect.reliability_floor,
		minimumDecisions: settings.collect.source_yield_alarm_min_decisions,
		sources: view.sources.map(({ retired, reliability_articles, reliability, publications, source_failures }) => (
			{ retired, reliability_articles, reliability, publications, source_failures }
		))
	});
}
