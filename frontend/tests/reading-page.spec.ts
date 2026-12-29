import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import taxonomy from '../../config/taxonomy.json' with { type: 'json' };
import type { BuildRecord } from '../scripts/build-state';
import { isVisualData } from '../src/lib/payload/drawing';
import { projectDayValue, sectionIdOf } from '../src/lib/payload/project';
import type { DigestDay, DigestView, SearchIndex, VisualData } from '../src/lib/payload/types';
import { dayReady } from './support/day-ready';
import { CANARY, newestDate, publishedDates } from './support/published';
import { uiConfig } from '../src/lib/server/config';

/** One reading journey covers the shared shell; never expand it into route or presentation matrices. */
const journey = process.env.IDHAZH_TEST_BUILD === 'real'
	? 'a reader opens a dated story from the built archive'
	: 'a reader can load stories, filter the day and keep the layout usable on a phone';

test(journey, async ({ page }) => {
	const build: BuildRecord = JSON.parse(readFileSync(
		join(process.cwd(), '..', 'backend', 'var', 'checks', 'build.json'), 'utf8'
	));
	const errors: string[] = [];
	const expectedMissing = new Set<string>();
	const missingResponses: string[] = [];
	page.on('pageerror', (error) => errors.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error' && !expectedMissing.has(message.location().url)) {
			errors.push(message.text());
		}
	});
	page.on('response', (response) => {
		if (response.status() !== 404) return;
		if (expectedMissing.has(response.url())) missingResponses.push(response.url());
		else errors.push(`404 ${response.url()}`);
	});
	await page.addInitScript(() => {
		window.addEventListener('error', (event) => {
			console.error(`[reader] ${event.message}`);
		});
		// The policy reports even a caught attempt, and a reader's browser shows it as a security error.
		document.addEventListener('securitypolicyviolation', (event) => {
			console.error(`[policy] ${event.violatedDirective} ${event.blockedURI} ${event.sourceFile}`);
		});
	});
	await page.setViewportSize({ width: 1920, height: 1080 });
	await page.goto('/');
	await dayReady(page);
	const stories = page.locator('article.item');
	const footer = page.getByRole('contentinfo');
	const archive = footer.getByRole('link', { name: 'Archive & search', exact: true });
	const continuation = page.locator('[data-continuation]');
	await expect(footer.getByRole('link', { name: 'Console', exact: true })).toBeVisible();
	await expect(footer.getByRole('link', { name: 'Source code', exact: true })).toBeVisible();
	const docs = footer.getByRole('link', { name: 'Docs', exact: true });
	const docsPage = await page.request.get(await docs.evaluate((link: HTMLAnchorElement) => link.href));
	expect(await docsPage.text()).toContain('How this digest works');
	await expect(stories.first()).toBeVisible();
	await expect(stories.first().locator('[data-item-summary]').first()).not.toBeEmpty();

	// A story's Ask link puts its headline in the chat box; nothing is sent.
	const headline = await stories.first().getByRole('heading').innerText();
	await stories.first().getByRole('link', { name: 'Ask about this story', exact: true }).click();
	await expect(page.getByRole('textbox', { name: 'Your question', exact: true })).toHaveValue(`What happened: ${headline}`);
	await page.goto('/');
	await dayReady(page);
	if (build.mode === 'real') {
		const status = await continuation.getByRole('status').innerText();
		const progress = status.match(/^Showing (\d+) of (\d+) stor(?:y|ies)$/);
		const more = continuation.getByRole('button', { name: 'Show more stories', exact: true });
		if (progress) {
			const [, displayed, reachable] = progress.map(Number);
			expect(displayed).toBe(await stories.count());
			expect(displayed).toBeLessThan(reachable);
			await more.click();
			await expect(stories.nth(displayed)).toBeFocused();
		} else {
			expect(status).toMatch(/^(End of this edition|All stories in this view shown)$/);
			await expect(more).toHaveCount(0);
		}
		const editionDate = await page.locator('h1 time').getAttribute('datetime');
		if (!editionDate) throw new Error('the home edition must name its date');
		const dayAsset = new URL(`/digest/${editionDate.replaceAll('-', '/')}/digest.json`, page.url()).href;
		// Check the dated route fetches and renders without depending on the day's
		// topic counts, edition status or charts.
		await archive.click();
		await expect(page).toHaveURL(new URL('/archive/', page.url()).href);
		const link = page.locator('[data-story-list="rows"]').getByRole('link').first();
		await link.click();
		await dayReady(page);
		const id = decodeURIComponent(new URL(page.url()).hash.slice(1));
		const story = page.locator(`article.item[id=${JSON.stringify(id)}]`);
		await expect(story).toBeVisible();
		await expect(story.locator('[data-item-summary]').first()).not.toBeEmpty();

		// Home already holds a seed, so a missing full payload is not a missing edition.
		expectedMissing.add(dayAsset);
		await page.route(dayAsset, (route) => route.fulfill({ status: 404, body: '' }), { times: 1 });
		await page.goto('/');
		const retry = page.getByRole('button', { name: 'Try again', exact: true });
		await expect(retry).toBeVisible();
		await expect(stories.first()).toBeVisible();
		await expect(archive).toBeVisible();
		await expect(more).toHaveCount(0);
		await expect(continuation.getByRole('status')).not.toHaveText('End of this edition');
		await retry.click();
		await dayReady(page);
		expect(missingResponses).toEqual([dayAsset]);
		expect(errors).toEqual([]);
		return;
	}
	const before = await stories.count();
	expect(before).toBeGreaterThan(1);
	const title = await stories.first().getByRole('heading').innerText();
	expect(title.trim()).not.toBe('');
	const widths = await page.evaluate(() => {
		const frame = document.querySelector<HTMLElement>('.frame')!;
		return {
			frame: frame.getBoundingClientRect().width,
			viewport: document.documentElement.clientWidth
		};
	});
	expect(widths.frame).toBeCloseTo(widths.viewport, 0);
	async function expectFullArticleWidth() {
		const geometry = await stories.first().evaluate((article) => {
			const body = article.querySelector<HTMLElement>('.item-body')!;
			const prose = article.querySelector<HTMLElement>('.prose')!;
			const rail = article.querySelector<HTMLElement>('.item-rail')!;
			const stream = article.closest<HTMLElement>('.day-stream')!;
			const day = article.closest<HTMLElement>('.day')!;
			const style = getComputedStyle(article);
			return {
				day: day.getBoundingClientRect().width,
				stream: stream.getBoundingClientRect().width,
				card: article.getBoundingClientRect().width,
				body: body.getBoundingClientRect().width,
				prose: prose.getBoundingClientRect().width,
				bodyBottom: body.getBoundingClientRect().bottom,
				footerTop: rail.getBoundingClientRect().top,
				rightInset: article.getBoundingClientRect().right - body.getBoundingClientRect().right,
				expectedInset: Number.parseFloat(style.paddingRight) + Number.parseFloat(style.borderRightWidth)
			};
		});
		expect(Math.abs(geometry.day - geometry.stream)).toBeLessThanOrEqual(1);
		expect(Math.abs(geometry.stream - geometry.card)).toBeLessThanOrEqual(1);
		expect(Math.abs(geometry.body - geometry.prose)).toBeLessThanOrEqual(1);
		expect(Math.abs(geometry.rightInset - geometry.expectedInset)).toBeLessThanOrEqual(1);
		expect(geometry.footerTop).toBeGreaterThanOrEqual(geometry.bodyBottom);
	}
	await expectFullArticleWidth();
	await expect(page.locator('[data-time-note]')).toHaveCount(0);
	await expect(stories.locator('[data-item-time]').first()).toContainText('UTC');
	await expect(stories.locator('time[data-item-time]').first())
		.toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T.+Z$/);
	await expect(stories.locator('[data-band], [data-band-reason]')).toHaveCount(0);

	await expect(page.locator('[data-leading]')).toBeVisible();
	const leading = await page.locator('[data-leading]').boundingBox();
	const firstStory = await stories.first().boundingBox();
	expect(leading!.y + leading!.height).toBeLessThanOrEqual(firstStory!.y);
	await page.setViewportSize({ width: 1280, height: 900 });
	await expectFullArticleWidth();
	await page.setViewportSize({ width: 1920, height: 1080 });
	const edition = page.getByRole('region', { name: 'About today' });
	await expect(edition.getByRole('heading', { level: 1 })).toBeVisible();
	await expect(edition.getByRole('heading', { level: 1 }).locator('time')).toHaveAttribute('datetime', newestDate());
	await expect(edition).toContainText(/\d+ stories/);
	await expect(edition).toContainText(/Updated \d{2}:\d{2} UTC/);
	await expect(edition).not.toContainText('did not finish');
	await expect(edition).not.toContainText('added after');
	const editionText = await edition.innerText();
	await expect(page.locator('[data-site-tagline]')).toHaveCount(0);
	await expect(page.locator('[data-filter-note]')).toHaveCount(0);
	const openSearch = page.getByRole('button', { name: 'Search this page' });
	await openSearch.click();
	const searchEditions = page.getByRole('button', { name: 'Search editions' });
	await expect(searchEditions).toHaveCSS('clip-path', 'inset(50%)');
	const field = page.locator('#page-filter');
	await field.click();
	const original = await field.elementHandle();
	const position = await field.boundingBox();
	async function stableField() {
		await expect(field).toBeFocused();
		expect(await field.evaluate((node, first) => node === first, original)).toBe(true);
		const current = await field.boundingBox();
		expect(current?.x).toBe(position?.x);
		expect(current?.y).toBe(position?.y);
	}
	const prefix = title.slice(0, uiConfig().filter_min_chars + 1);
	for (const [index, character] of [...prefix].entries()) {
		await page.keyboard.insertText(character);
		await stableField();
		if (index === 0) {
			await expect(searchEditions).toBeVisible();
			await expect(page.locator('[data-search-block="day"]'))
				.toContainText('Searching editions downloads');
		}
	}
	await expect(page.locator('[data-leading]')).toHaveCount(0);
	await page.keyboard.insertText(title.slice(prefix.length));
	await expect.poll(() => stories.count()).toBeLessThan(before);
	await expect(stories.first().getByRole('heading')).toHaveText(title);
	await expect(continuation.getByRole('status')).toHaveText('All matching stories shown');
	await expectFullArticleWidth();
	await expect(searchEditions).toBeVisible();
	await expect(searchEditions).toHaveCSS('clip-path', 'none');
	await expect(page.locator('[data-filter-note]')).not.toContainText('Press Enter');
	await expect(edition).toHaveText(editionText);
	await page.keyboard.press('Home');
	await page.keyboard.press('ArrowRight');
	await page.keyboard.insertText('x');
	await stableField();
	expect(await field.evaluate((node: HTMLInputElement) => node.selectionStart)).toBe(2);
	await page.keyboard.press('Backspace');
	await page.keyboard.press('ControlOrMeta+A');
	await page.keyboard.press('Backspace');
	await stableField();
	await expect(page.locator('[data-leading]')).toBeVisible();
	await expect(stories.first()).toBeVisible();
	await expect(searchEditions).toHaveCSS('clip-path', 'inset(50%)');
	await expect(page.locator('[data-filter-note]')).toHaveCount(0);

	// Topic and All links change selection, not the reading shell.
	const topic = page.locator('[data-topic-row] a').nth(1);
	const topicHref = await topic.getAttribute('href');
	await topic.click();
	await expect(page).toHaveURL(new URL(topicHref!, page.url()).href);
	await dayReady(page);
	await expectFullArticleWidth();
	const all = page.getByRole('link', { name: /^All \d+/ });
	const allHref = await all.getAttribute('href');
	await all.click();
	await expect(page).toHaveURL(new URL(allHref!, page.url()).href);
	await dayReady(page);
	await expectFullArticleWidth();
	const datedLeading = await page.locator('[data-leading]').boundingBox();
	const datedFirst = await stories.first().boundingBox();
	expect(datedLeading!.y + datedLeading!.height).toBeLessThanOrEqual(datedFirst!.y);
	const deepId = await stories.last().getAttribute('id');
	await page.goto(`${new URL(page.url()).pathname}#${deepId}`);
	await expect(page.locator(`article[id="${deepId}"]`)).toBeFocused();
	await expectFullArticleWidth();
	await page.goto('/');
	await dayReady(page);
	const originalLink = stories.first().getByRole('link', { name: 'Read the original' });
	const marked = page.locator(`article.item[id=${JSON.stringify(await stories.first().getAttribute('id'))}]`);
	// Exercise the real read handler without leaving the local published fixture.
	await originalLink.evaluate((link) => link.addEventListener('click', (event) => event.preventDefault(), { once: true }));
	await originalLink.click();
	const options = page.getByText('Reading options', { exact: true });
	const readingControls = page.locator('details').filter({ has: options });
	const unreadOnly = readingControls.getByLabel('Unread only');
	const lastStory = (await stories.last().boundingBox())!;
	await expect(options).toBeVisible();
	expect((await options.boundingBox())!.y).toBeGreaterThanOrEqual(lastStory.y + lastStory.height);
	await expect(unreadOnly).toBeHidden();
	await options.press('Enter');
	await unreadOnly.check();
	await expect(marked).toHaveCount(0);
	const clear = readingControls.getByRole('button', { name: "Clear this edition's read marks" });
	await clear.press('Enter');
	await expect(clear).toBeFocused();
	await expect(clear).toBeDisabled();
	await expect(unreadOnly).not.toBeChecked();
	await expect(marked).toBeVisible();
	await expect(readingControls).toContainText('Read marks cleared for this edition.');
	await page.emulateMedia({ reducedMotion: 'reduce' });
	const backToTop = page.getByRole('button', { name: 'Back to top' });
	await page.locator('[data-site-header]').evaluate((header) =>
		window.scrollTo(0, scrollY + header.getBoundingClientRect().bottom + 1));
	await expect(backToTop).toHaveCSS('position', 'fixed');
	await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
	await expect(backToTop).toHaveCSS('position', 'fixed');
	await expect(backToTop).toHaveCSS('opacity', '0');
	await page.evaluate(() => window.scrollBy(0, -100));
	await expect(backToTop).toHaveCSS('opacity', '1');
	await expect(backToTop).toHaveText('');
	await backToTop.focus();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('region', { name: 'About today' }).getByRole('heading', { level: 1 })).toBeFocused();
	await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
	await expect(page.locator('[data-back-to-top]')).toHaveCount(0);
	await page.emulateMedia({ reducedMotion: 'no-preference' });

	let chartCase: {
		date: string; itemId: string; path: string; data: VisualData; plainItemId: string
	} | null = null;
	if (build.mode === 'canary') {
		const date = newestDate();
		const [year, month, day] = date.split('-');
		const response = await page.request.get(`/digest/${year}/${month}/${day}/digest.json`);
		expect(response.ok()).toBe(true);
		const published: DigestDay = await response.json();
		const visibleIds = new Set(await stories.evaluateAll((nodes) => nodes.map((node) => node.id)));
		const flagged = published.items.find((item) =>
			visibleIds.has(item.item_id) && item.band !== 'high' && item.band_reason !== null
		);
		if (!flagged) throw new Error('the reader canary must display a recorded confidence concern');
		const flaggedStory = page.locator(`article.item[id="${flagged.item_id}"]`);
		await expect(flaggedStory.locator('[data-band], [data-band-reason]')).toHaveCount(0);
		await expect(flaggedStory.locator('[data-item-foot]')).not.toContainText(
			/Parts of our summary|We could not check this summary|Our summary leaves out|Automated check found/
		);
		await expect(flaggedStory.getByRole('link', { name: 'Read the original' }))
			.toHaveAttribute('href', flagged.source_url);
		const chart = published.items.find((item) =>
			item.visual?.kind === 'chart' && item.visual.state === 'rendered'
		);
		const plain = published.items.find((item) => item.visual === null);
		if (!chart?.visual?.data_path || !plain) {
			throw new Error('the reader canary must carry a published numeric chart and no-visual story');
		}
		const chartResponse = await page.request.get(`/${chart.visual.data_path}`);
		expect(chartResponse.ok()).toBe(true);
		expect(await chartResponse.body()).toEqual(
			readFileSync(join(CANARY, '..', chart.visual.data_path))
		);
		const chartData: unknown = await chartResponse.json();
		if (!isVisualData(chartData)) {
			throw new Error('the published canary chart was refused by the real reader');
		}
		await page.setViewportSize({ width: 390, height: 844 });
		const chartStory = page.locator(`article.item[id="${chart.item_id}"]`);
		await chartStory.scrollIntoViewIfNeeded();
		await expect(chartStory.getByRole('img')).toBeVisible();
		const plainStory = page.locator(`article.item[id="${plain.item_id}"]`);
		await expect(plainStory.locator('[data-item-summary]').first()).not.toBeEmpty();
		await expect(plainStory.locator('figure, [role="status"]')).toHaveCount(0);
		const opinionCard = published.items.find((item) => item.article_kind === 'opinion');
		const reportCard = published.items.find((item) => item.article_kind === 'report');
		const unclassifiedCard = published.items.find(
			(item) => item.article_kind === null && item.sentiment === null && item.stances === null
		);
		if (!opinionCard || !reportCard || !unclassifiedCard) {
			throw new Error('the reader canary must include opinion, report, and unclassified items');
		}
		const opinionEyebrow = page.locator(`article.item[id="${opinionCard.item_id}"] [data-item-eyebrow]`);
		const opinionRow = opinionEyebrow.locator('[data-item-classifiers]');
		await expect(opinionRow).toBeVisible();
		await expect(opinionEyebrow.locator('.source .article-kind')).toContainText('Opinion');
		await expect(opinionRow.locator('[data-classifier-group="sentiment"]')).toContainText('Negative');
		await expect(opinionRow.locator('[data-classifier-group="stance"]')).toHaveCount(2);
		await expect(opinionRow.locator('[data-classifier-id="globalism"]')).toContainText('Globalism');
		await expect(opinionRow).not.toContainText('not-applicable');
		const flushAlignment = await page.locator(`article.item[id="${opinionCard.item_id}"]`).evaluate((article) => {
			const mark = article.querySelector<HTMLElement>('.source-mark')!;
			const heading = article.querySelector<HTMLElement>('.title')!;
			return Math.abs(mark.getBoundingClientRect().left - heading.getBoundingClientRect().left);
		});
		expect(flushAlignment).toBeLessThanOrEqual(1);
		const reportEyebrow = page.locator(
			`article.item[id="${reportCard.item_id}"] [data-item-eyebrow]`
		);
		const reportRow = reportEyebrow.locator('[data-item-classifiers]');
		await expect(reportEyebrow.locator('.article-kind')).toHaveCount(0);
		await expect(reportRow.locator('[data-classifier-group="sentiment"]')).toContainText('Neutral');
		await expect(reportRow.locator('[data-classifier-group="stance"]')).toHaveCount(1);
		const [negBg, neuBg, progBg, globBg] = await Promise.all([
			opinionRow.locator('[data-classifier-group="sentiment"]').evaluate((el) => getComputedStyle(el).backgroundColor),
			reportRow.locator('[data-classifier-group="sentiment"]').evaluate((el) => getComputedStyle(el).backgroundColor),
			opinionRow.locator('[data-classifier-group="stance"]').nth(0).evaluate((el) => getComputedStyle(el).backgroundColor),
			opinionRow.locator('[data-classifier-group="stance"]').nth(1).evaluate((el) => getComputedStyle(el).backgroundColor)
		]);
		expect(negBg).not.toBe(neuBg);
		expect(progBg).not.toBe(globBg);
		expect(progBg).not.toBe(negBg);
		const hoveredPill = reportRow.locator('[data-classifier-group="stance"]').first();
		await expect(hoveredPill).toContainText('Constitutionalism');
		// Scroll closes the tooltip, so settle the card before starting hover.
		await hoveredPill.evaluate((pill) => pill.scrollIntoView({ block: 'center', behavior: 'instant' }));
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		await hoveredPill.hover();
		const pillTooltip = page.locator('[data-classifier-tooltip="constitutionalism"]');
		await expect(pillTooltip).toBeVisible();
		await expect(pillTooltip).toContainText('Strong State vs Checks');
		await expect(pillTooltip).toContainText('Constitutionalism');
		await expect(pillTooltip).toContainText('State power must stay checked by courts and laws.');
		await page.keyboard.press('Escape');
		await expect(page.locator('[data-classifier-tooltip]')).toHaveCount(0);
		await expect(
			page.locator(`article.item[id="${unclassifiedCard.item_id}"]`)
				.locator('.article-kind, [data-item-classifiers]')
		).toHaveCount(0);
		chartCase = {
			date, itemId: chart.item_id, path: chart.visual.data_path, data: chartData,
			plainItemId: plain.item_id
		};
	}

	await page.setViewportSize({ width: 390, height: 844 });
	// The longest update time, a run after midnight, keeps its "UTC" on a phone.
	const stamp = page.locator('[data-day-stamp]');
	await stamp.locator('small').evaluate((small) => (small.textContent = 'Updated Wed 00:00 UTC'));
	expect(await stamp.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
	await openSearch.click();
	await expect(page.locator('#page-filter')).toBeVisible();
	await expect.poll(() => page.evaluate(
		() => document.documentElement.scrollWidth <= document.documentElement.clientWidth
	)).toBe(true);
	const previous = footer.getByRole('link', { name: /^Day before/ });
	const previousDate = publishedDates().at(-2);
	if (!previousDate) throw new Error('the reader canary must publish a previous edition');
	await previous.click();
	await expect(page).toHaveURL(new URL(`/${previousDate}/`, page.url()).href);
	await dayReady(page);

	await page.setViewportSize({ width: 1920, height: 1080 });
	await page.goto('/archive/');
	expect(await page.locator('.frame').evaluate((node) => node.getBoundingClientRect().width))
		.toBe(widths.frame);
	const archiveProse = page.locator('.story-prose').first();
	await expect(archiveProse).toBeVisible();
	expect(await archiveProse.evaluate((node) =>
		Math.abs(node.getBoundingClientRect().width -
			node.closest('.story-row')!.getBoundingClientRect().width) <= 1
	)).toBe(true);
	if (chartCase) {
		await page.setViewportSize({ width: 390, height: 844 });
		const { date, itemId, path, data, plainItemId } = chartCase;
		const assetUrl = new URL(`/${path}`, page.url()).href;
		for (const missing of [true, false]) {
			if (missing) expectedMissing.add(assetUrl);
			await page.route(assetUrl, (route) => route.fulfill(missing
				? { status: 404, body: '' }
				: { contentType: 'application/json', body: JSON.stringify({ ...data, marks: [] }) }
			));
			const refusal = page.waitForEvent('console', (message) =>
				message.type() === 'warning' && message.text().includes(path)
			);
			await page.goto('/archive/');
			await page.locator(`a[href="/${date}/#${itemId}"]`).click();
			await dayReady(page);
			const chartStory = page.locator(`article.item[id="${itemId}"]`);
			await chartStory.scrollIntoViewIfNeeded();
			await refusal;
			await expect(chartStory.locator('[data-item-summary]').first()).not.toBeEmpty();
			await expect(chartStory.getByRole('img')).toHaveCount(0);
			const plain = page.locator(`article.item[id="${plainItemId}"]`);
			await expect(plain.locator('[data-item-summary]').first()).not.toBeEmpty();
			await expect(plain.locator('figure, [role="status"]')).toHaveCount(0);
			await page.unroute(assetUrl);
			await page.reload();
			await dayReady(page);
			await chartStory.scrollIntoViewIfNeeded();
			await expect(chartStory.getByRole('img')).toBeVisible();
		}
		expect(missingResponses).toEqual([assetUrl]);

		const dayPath = `/${date}/`;
		const dayAsset = new URL(`/digest/${date.replaceAll('-', '/')}/digest.json`, page.url()).href;
		const original: DigestView = await (await page.request.get(dayAsset)).json();
		const old = original.items.find((item) => item.item_id === plainItemId)!;
		const section = taxonomy.sections.find((entry) =>
			entry.status === 'active' && entry.id !== sectionIdOf(old))!;
		const tag = taxonomy.tags.find((entry) =>
			entry.status === 'active' && entry.display_name.includes(' '))!;
		const correctedTitle = 'A corrected afternoon edition';
		const changedItems = original.items.map(({ vertical, desk, lenses, ...item }) => ({
			...item,
			section_id: item.item_id === old.item_id ? section.id : null,
			tags: item.item_id === old.item_id ? [tag.id] : [],
			title: item.item_id === old.item_id ? correctedTitle : item.title
		}));
		const fresh = projectDayValue({ ...original, items: changedItems });
		const older = {
			...fresh,
			generated_at: new Date(Date.parse(original.generated_at!) - 1000).toISOString()
		};
		await page.route(dayAsset, (route) => route.fulfill({ json: fresh }));
		await page.route(dayAsset, (route) => route.fulfill({ json: older }), { times: 1 });
		// The tab already holds this date from the dated route. Home must fetch it
		// again, reject the older response, then adopt the corrected bytes on retry.
		await page.locator('[data-site-header] a[href="/"]').first().click();
		const card = page.locator(`article.item[id=${JSON.stringify(old.item_id)}]`);
		const retry = page.getByRole('button', { name: 'Try again', exact: true });
		await expect(retry).toBeVisible();
		await expect(card.getByRole('heading')).toHaveText(old.title);
		await retry.click();
		await dayReady(page);
		await expect(card.getByRole('heading')).toHaveText(correctedTitle);
		await expect(card.locator('.topic-chip')).toHaveText(section.display_name);
		await expect(card.locator('.lens-group')).toContainText(tag.display_name);
		await expect(page.getByRole('link', { name: `All ${original.items.length}` })).toBeVisible();

		const unsectioned = projectDayValue({
			...fresh, items: changedItems.map((item) => ({ ...item, section_id: null }))
		});
		const monthAsset = new URL(`/index/${date.slice(0, 7)}.json`, page.url()).href;
		const index: SearchIndex = await (await page.request.get(monthAsset)).json();
		await page.route(monthAsset, (route) => route.fulfill({ json: {
			...index,
			entries: index.entries.map(({ vertical, ...entry }) => entry.item_id === old.item_id
				? { ...entry, title: correctedTitle } : { ...entry, vertical })
		} }));
		await page.unroute(dayAsset);
		await page.route(dayAsset, (route) => route.fulfill({ json: unsectioned }));
		// A direct revisit releases the earlier full response held in this tab.
		await page.goto('/archive/');
		const link = page.getByRole('link', { name: correctedTitle });
		await expect(link).toHaveAttribute('href', `${dayPath}#${old.item_id}`);
		await link.click();
		await dayReady(page);
		await expect(card).toBeFocused();
		await expect(card.locator('.topic-chip')).toHaveCount(0);
		await expect(page.locator('[data-topic-row]')).toHaveCount(0);
		await openSearch.click();
		await page.getByRole('searchbox', { name: /Filter this page/ }).fill(tag.display_name);
		await expect(stories).toHaveCount(1);
		await expect(card.locator('.lens-group')).toContainText(tag.display_name);

		expectedMissing.add(dayAsset);
		await page.route(dayAsset, (route) => route.fulfill({ status: 404 }), { times: 1 });
		await page.goto(dayPath);
		await expect(page.locator('[data-error-screen][data-status="404"]')).toBeVisible();
		expect(missingResponses).toEqual([assetUrl, dayAsset]);
	}
	expect(errors).toEqual([]);
});

test('Listen reads with the browser voice when the downloaded voice cannot be fetched', async ({ page, context }) => {
	const blocked: string[] = [];
	const asked: string[] = [];
	page.on('console', (message) => {
		if (message.text().includes('Content Security Policy')) blocked.push(message.text());
	});
	await context.route('https://huggingface.co/**', (route) => {
		asked.push(route.request().url());
		return route.fulfill({ status: 404, body: '' });
	});
	await page.goto('/');
	await dayReady(page);
	await page.locator('article.item').first().getByRole('button', { name: 'Read this summary aloud' }).click();
	await expect(page.locator('[data-listen-dock]')).toBeVisible();
	await expect(page.locator('[data-notice]')).toContainText("browser's voice");
	expect(asked).not.toEqual([]);
	expect(blocked).toEqual([]);

	// A speed tapped on the wheel survives the wheel closing.
	const speed = page.locator('[data-listen-dock]').getByRole('button', { name: /^Speed / });
	await speed.click();
	await page.getByRole('option', { name: '1.5x' }).click();
	await expect(page.getByRole('listbox', { name: 'Reading speed' })).toBeHidden();
	await page.waitForTimeout(600);
	await expect(speed).toHaveAccessibleName('Speed 1.5x. Choose a speed');

	// The wheel's own scrolling never picks a speed, and other player updates never move it.
	await speed.click();
	const wheel = page.getByRole('listbox', { name: 'Reading speed' });
	await wheel.evaluate((drum) => (drum.scrollTop = 0));
	await page.locator('[data-listen-dock] [role="switch"]').evaluate((autoplay: HTMLElement) => autoplay.click());
	await page.waitForTimeout(600);
	// Still on the first speed, not pulled back to the chosen one.
	expect(await wheel.evaluate((drum) => drum.scrollTop)).toBeLessThan(18);
	await expect(speed).toHaveAccessibleName('Speed 1.5x. Choose a speed');
	// A swipe picks where it comes to rest.
	await wheel.dispatchEvent('pointerdown', { pointerType: 'touch' });
	await wheel.evaluate((drum) => (drum.scrollTop = drum.scrollHeight));
	await expect(speed).toHaveAccessibleName('Speed 2x. Choose a speed');
	await page.keyboard.press('Escape');

	// Enter on a voice closes the menu instead of reopening it.
	await page.getByRole('button', { name: /Change voice/ }).press('Enter');
	await page.getByRole('radio', { checked: true }).press('Enter');
	await expect(page.getByRole('dialog', { name: 'Voice' })).toBeHidden();
});
