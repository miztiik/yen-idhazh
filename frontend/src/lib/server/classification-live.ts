/** Count the published window's classifications once per changed day, reading only what the counts need. */
import { statSync } from 'node:fs';
import type { ClassificationLiveData, ClassificationLiveDay } from '$lib/console/voices/classification-series';
import { projectClassificationDay, type ClassifiedDay } from '$lib/console/voices/project-classification-day';
import { DIGEST_ROOT, digestPath, publishedDates, readDayWith } from './payload';
import { stampedHold } from './stamped-hold';

/** Counted days by file path, each kept while its file's modified time and size are unchanged, so a dev server re-reads a day the pipeline rewrote. */
const counted = stampedHold<ClassificationLiveDay>();

function countedDay(date: string, root: string, wanted: Set<string>): ClassificationLiveDay | null {
	const path = digestPath(date, root);
	const stat = path === null ? undefined : statSync(path, { throwIfNoEntry: false });
	if (path === null || stat === undefined) return null;
	wanted.add(path);
	const stamp = `${stat.mtimeMs}:${stat.size}`;
	const held = counted.peek(path, stamp);
	if (held !== undefined) return held;
	const day = readDayWith(date, (raw) => projectClassificationDay({
		date,
		items: raw.items as ClassifiedDay['items'],
		runs: raw.runs as ClassifiedDay['runs']
	}), root);
	if (day !== null) counted.set(path, stamp, day);
	return day;
}

export function classificationLiveData(windowDays: number, root: string = DIGEST_ROOT): ClassificationLiveData {
	const wanted = new Set<string>();
	const days = publishedDates(root, windowDays).sort().flatMap((date) => {
		const day = countedDay(date, root, wanted);
		return day === null ? [] : [day];
	});
	counted.keep(wanted);
	return { days, through: days.at(-1)?.date ?? null };
}
