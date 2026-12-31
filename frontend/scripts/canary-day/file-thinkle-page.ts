/** Which exchange does the test site's Thinkle page hold? */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	THINKLE_PAGE_DIRECTORY, THINKLE_PAGE_VERSION, ThinklePageMonthSchema
} from '../../../packages/common-contracts/src/schemas/thinkle-page.schema';
import { DATE, SCORE_RUN_ID } from './declare-canary-day';

export function fileThinklePage(site: string): void {
	const folder = join(site, THINKLE_PAGE_DIRECTORY);
	const month = DATE.slice(0, 7);
	const held = ThinklePageMonthSchema.parse({
		version: THINKLE_PAGE_VERSION,
		month,
		entries: [{
			date: DATE, run_id: SCORE_RUN_ID, item_id: 'ai-01', title: 'Permits',
			a: 'The Rule Board promises permits within a day.',
			b: 'Splendid. I have brought a tent to find out which day.',
			hidden: 'The tent needs its own permit.'
		}]
	});
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, `${month}.json`), `${JSON.stringify(held)}\n`);
}
