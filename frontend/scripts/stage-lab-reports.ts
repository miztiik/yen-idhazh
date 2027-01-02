/** Which staged small-model reports get the site's menu? */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { frameLabReport } from './frame-lab-report';
import { listSiteReports } from './lab-reports.mjs';
import { readMenuSettings } from './read-menu-settings';
import { renderSiteMenu } from './render-site-menu';

const pages: string[] = listSiteReports('static', new Date());
const menu = renderSiteMenu('../../', readMenuSettings());
let framed = 0;
for (const page of pages) {
	const staged = join('static', ...page.split('/'));
	const served = frameLabReport(readFileSync(staged, 'utf8'), menu);
	// One odd report must not stop the site publishing; it keeps its own menu and says so.
	if (served === null) {
		console.log(`::warning title=Small-model report kept its own menu::${page} lacks the menu or content policy the site replaces.`);
		continue;
	}
	writeFileSync(staged, served);
	framed += 1;
}

console.log(`published reports: ${framed} of ${pages.length} given the site menu.`);
