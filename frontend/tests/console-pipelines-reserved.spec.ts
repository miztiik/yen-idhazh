/** Native waiting geometry and four nothings remain representative integration evidence. */
import { expect, test, type Page, type Route } from './support/door-page';
import { FIRST, THROUGH, dayBefore, packedPipelines, servePipelines } from './support/pipelines-ledgers';
import { clientCode, drawClient } from './support/console-window/client-render';
import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The console's reserved shape, and the four different nothings behind it.
 *
 * Native panels hold no ledger rows when the document arrives; private
 * published-day panels keep their build-time inputs. The native split makes
 * "nothing" into four, and the page used to draw three of them the same
 * way: an unmarked gap. A quiet pipeline and a broken fetch were one picture,
 * which is the exact pair this console exists to tell apart.
 *
 * What this file holds:
 *
 * - **The oracle.** Every console panel's bounding box, measured twice in ONE
 *   page session - while the months are still in the air, and once they have
 *   landed - and compared. A CSS property is not checked, because a CSS
 *   property is not what moves under a reader's cursor. The chrome case reads
 *   the whole column rather than the panels alone, and cuts the set at the
 *   first panel's top rather than at the fold - a fold is a question about the
 *   runner's fonts, and this one was six pixels from answering it wrongly.
 * - **One timeline.** Every shimmering block shares the moving sweep position,
 *   including a block mounted late.
 * - **Reduced motion.** Waiting frames retain their axes and loading words,
 *   without an animation or a frozen gradient.
 * - **A state per state**, each with the sentence it prints.
 *
 * Every case blocks the service worker. A "the payload did not arrive" case is a
 * lie while a worker can serve the payload out of its own cache.
 */

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ context }) => {
	await context.addInitScript(() => Object.defineProperty(globalThis, '__ARCHIVE_BASE_URL__', { value: '', configurable: true }));
});

const INDEX = (url: URL) => url.pathname.endsWith('/state/compact/item-health/index/daily.json');
let release: (() => void) | undefined;
let heldRequests = 0;
let quietRoot: string;
let missingRoot: string;
let legacyCode: string;
test.beforeAll(async () => {
	const count = Math.round((Date.parse(`${THROUGH}T00:00:00Z`) - Date.parse(`${FIRST}T00:00:00Z`)) / 86_400_000);
	quietRoot = await packedPipelines('reserved-quiet', Array.from({ length: count + 1 }, (_, at) =>
		({ covers: dayBefore(THROUGH, count - at), rows: [] })));
	missingRoot = await packedPipelines('reserved-missing', []);
	for (const ledger of ['item-health', 'summary-quality-evals']) {
		for (const period of ['daily', 'monthly', 'yearly']) {
			rmSync(resolve(missingRoot, 'compact', ledger, 'index', `${period}.json`));
		}
	}
	legacyCode = await clientCode([['LegacyReserved', './tests/fixtures/panels/LegacyReserved.svelte']]);
});
test.afterEach(() => { release?.(); release = undefined; });

async function hydrated(page: Page) {
	if (release !== undefined) await expect.poll(() => heldRequests).toBeGreaterThan(0);
	await expect(page.locator('[data-console-panels="pipelines"]')).toHaveAttribute(
		'data-route-state',
		/loading|ok|quiet|missing|unreachable/
	);
}

async function settled(page: Page) {
	release?.();
	release = undefined;
	await expect(page.locator('[data-console-panels="pipelines"]')).not.toHaveAttribute(
		'data-route-state',
		'loading',
		{ timeout: 20_000 }
	);
}

/** Every panel on the page, keyed by its title, with the box it occupies. */
async function panelBoxes(page: Page): Promise<Record<string, [number, number, number, number]>> {
	return page.locator('[data-console-panel]').evaluateAll((nodes) => {
		const boxes: Record<string, [number, number, number, number]> = {};
		for (const node of nodes) {
			const box = node.getBoundingClientRect();
			boxes[node.getAttribute('data-console-panel') ?? ''] = [
				Math.round(box.x),
				Math.round(box.width),
				Math.round(box.height),
				// The offset from the top of the DOCUMENT, not the viewport: the
				// question is whether anything MOVED, and a scroll would answer it
				// wrongly either way.
				Math.round(box.top + window.scrollY)
			];
		}
		return boxes;
	});
}

/** Release the actual declared index only after the waiting frame is measured. */
async function holdMonths(page: Page) {
	heldRequests = 0;
	const held = new Promise<void>((resolve) => release = resolve);
	await page.route(INDEX, async (route: Route) => {
		heldRequests += 1;
		await held;
		await route.continue();
	});
}

/** The panels on this route whose content comes out of the fetch.
 *
 * Each body is a chart, a readout strip and a shape switch, and the last two
 * exist only once there is a series to read and a shape to switch - so these
 * boxes grow when the rows land, and they are the ONLY boxes that may. Naming
 * them here is what makes the oracle below strong: a third panel that starts
 * changing size fails, whatever the reason.
 */
const FETCHED_PANELS = ['What is failing, by stage', "Where an item's time went",
	'Time per item by stage', 'What one summary cost',
	'Model processing time by run', 'Parked queue wait by run',
	'Article timings by recorded shard',
	'Longest article work in the latest recorded run', 'Article age at processing start'];

/** The one the waiting and retry rows drive. Either would do; one is named so
 * those tests read about a single box rather than a set. */
const FETCHED_PANEL = FETCHED_PANELS[0];

/** Measure the retained title, control, date disclosure, navigation and panel blocks.
 *
 * Ancestors of fetched panels are excluded because they legitimately grow with
 * their content. Hidden text-measurement elements are not operator chrome.
 */
async function columnBoxes(page: Page): Promise<Record<string, [number, number, number, number]>> {
	return page
		.locator('[data-console-rail], #console-route-title, [data-window-control], [data-console-window-line], [data-console-panels] > *, [data-console-panel]')
		.evaluateAll((nodes, fetchedPanels) => {
			const fetched = fetchedPanels
				.map((title) => document.querySelector(`[data-console-panel="${title}"]`))
				.filter((node): node is Element => node !== null);
			const boxes: Record<string, [number, number, number, number]> = {};
			for (const node of nodes) {
				if (fetched.some((one) => node !== one && node.contains(one))) continue;
				const marker = [...node.attributes].find((attribute) =>
					attribute.name.startsWith('data-')
				);
				const named =
					node.getAttribute('data-console-panel') ??
					(node.id || (marker === undefined
						? node.tagName.toLowerCase()
						: marker.value === ''
							? marker.name
							: `${marker.name}=${marker.value}`));
				// The section headings carry no attribute at all, so the name alone is
				// not a key. The ordinal is stable because the DOM order is, and the
				// oracle fails anyway if a block appears or vanishes.
				let key = named;
				for (let n = 2; key in boxes; n += 1) key = `${named} (${n})`;
				const box = node.getBoundingClientRect();
				boxes[key] = [
					Math.round(box.x),
					Math.round(box.width),
					Math.round(box.height),
					Math.round(box.top + window.scrollY)
				];
			}
			return boxes;
		}, FETCHED_PANELS);
}

test('THE ORACLE: only the panel that is waiting for rows changes size', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await holdMonths(page);
	await page.goto('/console/');
	await hydrated(page);

	// While the months are in the air. Reading the boxes now is reading what an
	// operator sees in the first frame.
	await expect(page.locator('[data-console-panels="pipelines"]')).toHaveAttribute(
		'data-route-state',
		'loading'
	);
	const first = await panelBoxes(page);
	expect(Object.keys(first).length, 'the page drew no panels at all').toBeGreaterThan(3);

	await settled(page);
	await page.locator('#where-the-time-went').scrollIntoViewIfNeeded();
	await settled(page);
	// A frame after the rows land, so layout has run.
	await page.screenshot();
	const after = await panelBoxes(page);

	expect(Object.keys(after).sort(), 'a panel appeared or vanished when the rows landed').toEqual(
		Object.keys(first).sort()
	);

	// Size, not position: a panel below a region that grew has moved down, and
	// that is arithmetic rather than a defect. A panel that RESIZED is a panel
	// that reserved the wrong room.
	const resized = Object.keys(first)
		.filter((name) => first[name][1] !== after[name][1] || first[name][2] !== after[name][2])
		.map((name) => `${name}: ${JSON.stringify(first[name])} -> ${JSON.stringify(after[name])}`);
	expect(resized.filter((line) => !FETCHED_PANELS.some((name) => line.startsWith(`${name}:`))),
		`a private panel changed size:\n${resized.join('\n')}`).toEqual([]);
	for (const name of FETCHED_PANELS.slice(0, 2)) {
		expect(resized.some((line) => line.startsWith(`${name}:`)), `${name} never received its populated rows`).toBe(true);
	}
});

test('THE ORACLE: nothing above the first panel moves when the payload lands', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await holdMonths(page);
	await page.goto('/console/');
	await hydrated(page);
	const first = await columnBoxes(page);
	const panels = await panelBoxes(page);

	// Everything above the first panel: the chrome an operator is reading while
	// the months arrive. Moving one of these is the failure the reserved shape
	// exists to prevent - it moves what somebody is looking at.
	//
	// The set is cut at the first panel's own top rather than at the fold, and
	// that is not a detail. The fold-based form asked which blocks sat inside the
	// first 900px, and the first panel begins at 894 on this box - so it was
	// really asking how tall the runner's fonts were. It passed here every time
	// and emptied on `ubuntu-latest`, where the guard below fired. A cut made at
	// the panel holds at any viewport and on any machine.
	//
	// A block with no height is a `<noscript>` this browser will never draw, and a
	// set of those would satisfy the guard while proving nothing.
	const firstPanelTop = Math.min(...Object.values(panels).map((box) => box[3]));
	const chrome = Object.keys(first).filter(
		(name) => first[name][3] < firstPanelTop && first[name][2] > 0
	);
	expect(chrome).toEqual(expect.arrayContaining([
		'data-console-rail', 'console-route-title', 'data-window-control', 'console-window-line'
	]));

	await settled(page);
	await page.screenshot();
	const after = await columnBoxes(page);

	// Each block against its own former box, rather than the first panel's top
	// against its own. A top says only that the total height above it held, so a
	// block that grew by the amount its neighbour shrank would pass - and the
	// failure would name no block. This names the one that moved, which is the
	// whole of what a person needs to fix it. The window control is in the set by
	// its own name: it is the block that resized before the reserved shape landed,
	// when its price chips vanished as their months arrived.
	const moved = chrome
		.filter((name) => JSON.stringify(first[name]) !== JSON.stringify(after[name]))
		.map((name) => `${name}: ${JSON.stringify(first[name])} -> ${JSON.stringify(after[name])}`);
	expect(moved, `the chrome moved under the operator:\n${moved.join('\n')}`).toEqual([]);
	expect(Math.min(...Object.values(await panelBoxes(page)).map((box) => box[3]))).toBe(firstPanelTop);
});

test('THE ORACLE: the reserved chart box is the box the chart takes', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await holdMonths(page);
	await page.goto('/console/');
	await hydrated(page);

	const reserved = page.locator('[data-reserved="failure-mix"]');
	await expect(reserved).toBeVisible();
	const waiting = await reserved.boundingBox();
	const panel = page.locator('[data-console-panel="What is failing, by stage"]');
	const waitingPanel = ((await panel.boundingBox()) as { y: number }).y;
	// The box is exactly the chart height it reserves, and never an inch more.
	expect(Math.round((waiting as { height: number }).height)).toBe(220);

	await settled(page);
	await page.screenshot();

	// The reserved box is gone and the chart (preceded by its HeadlineMetric when present)
	// occupies the exact same horizontal column and starting slot inside the panel.
	await expect(reserved).toHaveCount(0);
	const settledPanel = ((await panel.boundingBox()) as { y: number }).y;
	const headline = panel.locator('[data-headline-metric]').first();
	const firstBlock = (await headline.count()) > 0
		? await headline.boundingBox()
		: await panel.locator('svg[data-chart-type="dateSeries"]').first().boundingBox();
	const replaced = await panel.locator('svg[data-chart-type="dateSeries"]').first().boundingBox();
	expect(waiting, 'nothing was reserved').not.toBeNull();
	expect(firstBlock, 'nothing replaced the reserved box').not.toBeNull();
	expect(replaced, 'nothing drew the chart').not.toBeNull();
	expect(Math.round((firstBlock as { y: number }).y - settledPanel)).toBe(
		Math.round((waiting as { y: number }).y - waitingPanel)
	);
	expect(Math.round((replaced as { x: number }).x)).toBe(Math.round((waiting as { x: number }).x));
	expect(Math.round((replaced as { width: number }).width)).toBe(
		Math.round((waiting as { width: number }).width)
	);
});

const RESERVED = 'failure-mix';

test('a waiting plot draws its Horizon Beam frame and ghost silhouette, and prints no number', async ({
	page
}) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await holdMonths(page);
	await page.goto('/console/');
	await hydrated(page);

	const box = page.locator(`[data-reserved="${RESERVED}"]`);
	const frame = page.locator(`[data-reserved-frame="${RESERVED}"]`);
	await expect(frame).toHaveAttribute('data-reserved-ticks', '6');
	await expect(box.locator('[data-horizon-beam]')).toBeAttached();
	expect(await box.locator('[data-horizon-ghosts] > span').count()).toBe(10);
	// A tick LABEL needs a value and there is no value, so an invented one is the
	// one thing a waiting plot may not print.
	expect(await frame.locator('text').count(), 'a waiting plot printed a number').toBe(0);
	await expect(box).toHaveAttribute('aria-busy', 'true');
});

test('THE ORACLE: every active Horizon Beam sweeps smoothly on the GPU compositor', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await holdMonths(page);
	await page.goto('/console/');
	await hydrated(page);

	const activeTracks = page.locator('[data-horizon-track][data-horizon-state="active"]');
	await expect(activeTracks.first()).toBeVisible({ timeout: 5_000 });
	await page.screenshot();

	const beams = activeTracks.locator('[data-horizon-beam]');
	await expect(beams.first()).toHaveCSS('background-image', /linear-gradient/);
	const info = await beams.evaluateAll((nodes) =>
		nodes.map((node) => {
			const style = getComputedStyle(node);
			return {
				animationName: style.animationName,
				running: node.getAnimations().length
			};
		})
	);
	expect(info.length, 'not enough waiting frames').toBeGreaterThan(5);
	for (const entry of info) {
		expect(entry.animationName).toContain('horizon-sweep');
		expect(entry.running).toBeGreaterThan(0);
	}
	const initialTransform = await beams.first().evaluate((node) => getComputedStyle(node).transform);
	await expect.poll(() => beams.first().evaluate((node) =>
		getComputedStyle(node).transform
	), { message: 'the GPU-composited sweep did not move' }).not.toBe(initialTransform);
});

test('under reduced motion waiting frames keep loading words and calm static Horizon Beam with zero animations', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.setViewportSize({ width: 1280, height: 900 });
	const html = readFileSync(resolve('build', 'index.html'), 'utf8');
	const styles = [...html.matchAll(/href="([^"]+\.css)"/g)].map((match) => match[1]);
	await drawClient(page, legacyCode, 'LegacyReserved', {}, styles);
	const block = page.locator('[data-shimmer="on"] .loading').first();
	await expect(block).toBeVisible();
	await expect(block.locator('[data-horizon-track]')).toHaveAttribute('data-horizon-state', 'active', { timeout: 2_000 });
	const look = await block.evaluate((node) => {
		const style = getComputedStyle(node);
		const beam = node.querySelector('[data-horizon-beam]');
		const track = node.querySelector('[data-horizon-track]');
		const beamStyle = beam ? getComputedStyle(beam) : null;
		return {
			image: style.backgroundImage,
			running: node.getAnimations().length + (beam ? beam.getAnimations().length : 0),
			beamTransform: beamStyle?.transform ?? null,
			beamOpacity: beamStyle ? parseFloat(beamStyle.opacity) : 0,
			fullWidth: beam && track ? Math.abs(beam.getBoundingClientRect().width - track.getBoundingClientRect().width) < 1 : false
		};
	});
	expect(look.image).toBe('none');
	expect(look.running).toBe(0);
	expect(look.beamTransform).toBe('none');
	expect(look.beamOpacity).toBeCloseTo(0.65, 2);
	expect(look.fullWidth).toBe(true);
	await expect(block.locator('[data-reserved-frame]')).toBeVisible();
	await expect(block).toContainText('Loading chart data...');

	await holdMonths(page);
	await page.goto('/console/');
	await hydrated(page);
	await expect(page.locator('[data-horizon-track]').first()).toHaveAttribute(
		'data-horizon-state',
		'active',
		{ timeout: 5_000 }
	);
	await page.screenshot();

	const native = page.locator('[data-console-panels="pipelines"] .loading').first();
	await expect(native).toBeVisible();

	const nativeLook = await native.evaluate((node) => {
		const style = getComputedStyle(node);
		const beam = node.querySelector('[data-horizon-beam]');
		const beamStyle = beam ? getComputedStyle(beam) : null;
		return {
			image: style.backgroundImage,
			running: node.getAnimations().length + (beam ? beam.getAnimations().length : 0),
			beamTransform: beamStyle?.transform ?? null
		};
	});
	expect(nativeLook.image, 'a background shimmer gradient survived reduced motion').toBe('none');
	expect(nativeLook.running, 'an animation is still attached under reduced motion').toBe(0);
	expect(nativeLook.beamTransform, 'the Horizon Beam must sit static under reduced motion').toBe('none');
	await expect(native.locator('[data-reserved-frame]')).toBeVisible();
	await expect(native).toContainText('Loading chart data...');
});

test('QUIET: a window that was read and held nothing says so once, and names the widening', async ({
	page
}) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	// Every day is explicitly indexed and empty: no missing-day gap or failure.
	await servePipelines(page, quietRoot);
	await page.goto('/console/');
	await settled(page);

	const surface = page.locator('[data-console-panels="pipelines"]');
	await expect(surface).toHaveAttribute('data-route-state', 'quiet');

	// Said ONCE, above the panels and beside the control that would widen the
	// window, because every panel below is empty for the same reason.
	const standing = page.locator('[data-console-standing]');
	await expect(standing).toHaveCount(1);
	await expect(standing).toContainText('Nothing was recorded in these');
	await expect(page.locator('[data-window-preset="90"] input')).toBeEnabled();
	// Neutral, never a warning: an empty window is an answer, not a fault.
	await expect(page.locator('[data-reserved="failure-mix"]')).toHaveAttribute('data-tone', 'neutral');
	await expect(page.locator('[data-console-retry]')).toHaveCount(0);

	// The native frame names the quiet answer without inventing a numeric tick.
	await expect(page.locator('[data-reserved="failure-mix"]')).toHaveAttribute('data-panel-state', 'quiet');
	await expect(page.locator('[data-reserved="failure-mix"]')).toContainText('Nothing recorded.');
	await expect(page.locator('[data-reserved="failure-mix"] svg text')).toHaveCount(0);
});

test('MISSING: a ledger that was never published is not drawn as a quiet zero', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });

	// Valid empty indexes declare no first day. No date or zero can be inferred.
	await servePipelines(page, missingRoot);
	await page.goto('/console/');
	await settled(page);

	await page.locator('[data-window-preset]').last().click();
	await settled(page);

	const surface = page.locator('[data-console-panels="pipelines"]');
	await expect(surface).toHaveAttribute('data-route-state', 'missing');

	const standing = page.locator('[data-console-standing]');
	await expect(standing).toContainText(/of the record (?:is|are) not published yet\./);
	await expect(page.locator('[data-reserved="failure-mix"]')).toContainText('Not published yet.');
	await expect(page.locator('[data-reserved="failure-mix"] svg text')).toHaveCount(0);
	// No alarm and no retry: nothing went wrong and there is nothing to fetch.
	await expect(page.locator('[data-reserved="failure-mix"]')).toHaveAttribute('data-tone', 'neutral');
	await expect(page.locator('[data-console-retry]')).toHaveCount(0);
});

test('UNREACHABLE: a declared native fetch that did not arrive names its record and retries', async ({
	page
}) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await servePipelines(page, quietRoot);
	let refuse = true;
	await page.route(INDEX, async (route: Route) => {
		if (refuse) return route.abort();
		return route.fallback();
	});
	await page.goto('/console/');
	await settled(page);

	const surface = page.locator('[data-console-panels="pipelines"]');
	await expect(surface).toHaveAttribute('data-route-state', 'unreachable');

	const standing = page.locator('[data-console-standing]');
	await expect(standing).toContainText('did not arrive');
	// A warn tint, and it is the only one of the three settled states with a hue.
	await expect(page.locator('[data-reserved="failure-mix"]')).toHaveAttribute('data-tone', 'warn');

	// The retry names its own subject, so it is still true read out of context.
	const retry = page.locator('[data-console-retry]');
	await expect(retry).toBeVisible();
	const label = ((await retry.textContent()) ?? '').trim();
	expect(label).toBe('Fetch the record again');

	// And it recovers rather than sulking for the rest of the page's life.
	refuse = false;
	await retry.click();
	await settled(page);
	await expect(surface).toHaveAttribute('data-route-state', 'quiet');
});

test('a blocked fetch and a quiet pipeline do not draw the same picture', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });

	await servePipelines(page, quietRoot);
	await page.goto('/console/');
	await settled(page);
	const read = async () => ({
		state: await page
			.locator('[data-console-panels="pipelines"]')
			.getAttribute('data-route-state'),
		tone: await page.locator('[data-reserved="failure-mix"]').getAttribute('data-tone'),
		says: ((await page.locator('[data-console-standing]').textContent()) ?? '')
			.replace(/\s+/g, ' ')
			.trim(),
		retries: await page.locator('[data-console-retry]').count()
	});
	const quiet = await read();

	await page.route(INDEX, (route: Route) => route.abort());
	await page.goto('/console/');
	await settled(page);
	const broken = await read();

	// This is the whole reason the row exists. Four ways apart, not one.
	expect(broken.state).not.toBe(quiet.state);
	expect(broken.tone).not.toBe(quiet.tone);
	expect(broken.says).not.toBe(quiet.says);
	expect(quiet.retries).toBe(0);
	expect(broken.retries).toBe(1);
});

test('with no script the console says its panels are empty rather than leaving them bare', async ({
	page
}) => {
	// The signpost is in the document, not conditionally rendered, so it is there
	// for the reader who never runs a line of our code.
	const document = await (await page.request.get('/console/')).text();
	expect(document).toContain('data-console-noscript');
	const notes = [...document.matchAll(/<p\b[^>]*data-console-noscript[^>]*>([\s\S]*?)<\/p>/g)];
	expect(notes).toHaveLength(1);
	expect(notes[0][1].replace(/\s+/g, ' ').trim()).toBe('Published-record charts need JavaScript. Their headings and reserved frames remain below.');

	// And it is hidden from everyone else. `<noscript>` does that itself; this
	// is the check that nothing overrode it.
	await page.goto('/console/');
	await expect(page.locator('[data-console-noscript]')).toBeHidden();
});
