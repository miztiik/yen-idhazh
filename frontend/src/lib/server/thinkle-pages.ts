/** Which published exchanges does the Thinkle page hold, newest first? */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	THINKLE_PAGE_DIRECTORY, ThinklePageMonthSchema, type ThinklePageEntry
} from '../../../../packages/common-contracts/src/schemas/thinkle-page.schema';
import { PUBLIC_ROOT } from './payload';

/** The month files the page keeps, named back from the newest day's month; a month without one holds nothing. */
export function publishedThinkles(newestDay: string, months: number, root = PUBLIC_ROOT): ThinklePageEntry[] {
	const [year, month] = newestDay.split('-').map(Number);
	return Array.from({ length: months }, (_, back) => {
		const stamp = new Date(Date.UTC(year!, month! - 1 - back, 1)).toISOString().slice(0, 7);
		const path = join(root, THINKLE_PAGE_DIRECTORY, `${stamp}.json`);
		return existsSync(path) ? ThinklePageMonthSchema.parse(JSON.parse(readFileSync(path, 'utf8'))).entries : [];
	}).flat();
}
