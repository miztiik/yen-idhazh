/** Which preview pages and card images does this build write for shared stories?
 *
 * Run from `frontend/` before `vite build`, which copies `static/s/` into the site as it is.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	SHARE_PREVIEWS_CONFIG_CHECK_VERSION,
	SharePreviewsConfigSchema
} from '../../packages/common-contracts/src/schemas/config-files/share-previews-config.schema';
import { SourcesCatalogSchema } from '../../packages/common-contracts/src/schemas/config-files/sources-catalog.schema';
import { shareHref, storyHref } from '../src/lib/links';
import { uiConfig } from '../src/lib/server/config';
import { DIGEST_ROOT, publishedDates, REPO_ROOT } from '../src/lib/server/payload';
import { CARD_SIZE, drawShareCard, loadCardFonts } from './share-pages/draw-share-card';
import { placeReportSquares } from './share-pages/place-report-squares';
import { readCardTheme } from './share-pages/read-card-theme';
import { readShareDay, type ShareDay } from './share-pages/read-share-day';
import { clipDescription, REDIRECT_SCRIPT, REDIRECT_SCRIPT_NAME, renderSharePage } from './share-pages/render-share-page';
import { siteAddress } from './share-pages/resolve-site-address';
import { newsroomsBySource, selectSharedStories } from './share-pages/select-shared-stories';

const OUTPUT = join('static', 's');
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

const settingsFile = join(REPO_ROOT, 'config', 'share-previews.json');
const settings = SharePreviewsConfigSchema.parse(
	existsSync(settingsFile) ? readJson(settingsFile) : { version: SHARE_PREVIEWS_CONFIG_CHECK_VERSION }
);
const catalog = SourcesCatalogSchema.parse(readJson(join(REPO_ROOT, 'config', 'sources.json')));
const newsroomOf = newsroomsBySource([...catalog.feeds, ...catalog.retired]);
const siteName = uiConfig().site_title;
const theme = readCardTheme(readFileSync(join('src', 'styles', 'tokens.css'), 'utf8'));
const fonts = loadCardFonts(join('scripts', 'share-pages', 'fonts'));
const address = siteAddress(process.env);

// Replaced whole, so a story that left the window leaves no page behind.
rmSync(OUTPUT, { recursive: true, force: true });
mkdirSync(OUTPUT, { recursive: true });
writeFileSync(join(OUTPUT, REDIRECT_SCRIPT_NAME), REDIRECT_SCRIPT);

const dates = publishedDates(DIGEST_ROOT).slice(0, settings.window_days);
let pages = 0;
let bytes = 0;
for (const date of dates) {
	let day: ShareDay;
	try {
		day = readShareDay(DIGEST_ROOT, date);
	} catch (error) {
		console.warn(`share previews: ${date} is unreadable, day skipped - ${String(error)}`);
		continue;
	}
	for (const story of selectSharedStories(day, newsroomOf, settings.min_newsrooms)) {
		const sharePath = shareHref(address.base, date, story.item_id);
		const shareUrl = `${address.origin}${sharePath}`;
		let card: Buffer;
		try {
			card = await drawShareCard({
				siteName,
				date,
				headline: story.title,
				headlineMaxLines: settings.headline_max_lines,
				newsrooms: story.newsrooms,
				columns: placeReportSquares(date, story.reports, settings.chart_hours_per_column)
			}, theme, fonts);
		} catch (error) {
			console.warn(`share previews: ${date}/${story.item_id} has no page, its card failed - ${String(error)}`);
			continue;
		}
		const html = renderSharePage({
			siteName,
			title: story.title,
			description: clipDescription(story.summary, settings.description_max_chars),
			shareUrl,
			image: { url: `${shareUrl}card.png`, ...CARD_SIZE },
			storyPath: storyHref(address.base, date, story.item_id),
			scriptPath: `${address.base}/s/${REDIRECT_SCRIPT_NAME}`,
			iconPath: `${address.base}/favicon.svg`,
			colors: theme
		});
		const directory = join(OUTPUT, date, story.item_id);
		mkdirSync(directory, { recursive: true });
		writeFileSync(join(directory, 'card.png'), card);
		writeFileSync(join(directory, 'index.html'), html);
		pages += 1;
		bytes += card.length + Buffer.byteLength(html);
	}
}
console.log(
	`share previews: ${pages} page(s) over ${dates.length} published day(s), ${(bytes / 1_048_576).toFixed(2)} MB, ` +
		`addressed at ${address.origin}${address.base}`
);
