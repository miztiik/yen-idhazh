/** Which small-model reports does the site carry? */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DAY_MS = 86_400_000;
const LATEST = 'lab/small-model-tests/index.html';

/**
 * The newest report the publisher writes, then each numbered one over the configured days; without
 * the newest one there are none to look for.
 * @param {string} root
 * @param {Date} now
 * @returns {string[]} paths relative to the root
 */
export function listSiteReports(root, now) {
	if (!existsSync(join(root, LATEST))) return [];
	const { report_days: days } = JSON.parse(readFileSync(join('..', 'config', 'small-model-tests.json'), 'utf8'));
	if (!Number.isInteger(days) || days < 1) throw new Error('config report_days must be a positive integer');
	return [LATEST, ...numberedReports(root, days, now)];
}

/**
 * From today back `days` UTC days, count each day's report numbers up from 1 and stop at the first
 * missing one. Every page is asked for by name, so no folder is listed.
 * @param {string} publicRoot
 * @param {number} days
 * @param {Date} now
 * @returns {string[]} paths relative to the public root
 */
export function numberedReports(publicRoot, days, now) {
	const reports = [];
	for (let age = 0; age < days; age += 1) {
		const day = new Date(now.getTime() - age * DAY_MS).toISOString().slice(0, 10).replaceAll('-', '');
		for (let number = 1; ; number += 1) {
			const page = `lab/small-model-tests/${day}-${number}.html`;
			if (!existsSync(join(publicRoot, page))) break;
			reports.push(page);
		}
	}
	return reports;
}
