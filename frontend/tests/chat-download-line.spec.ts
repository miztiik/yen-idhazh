/** Does the chat page say it is downloading the helper models only while their bytes arrive? */
import { expect, test, type Page } from '@playwright/test';
import strategy from '../../config/curious-chat/model-strategy.json' with { type: 'json' };
import chat from '../../config/curious-chat/settings.json' with { type: 'json' };

const { reranker, verifier } = strategy.helpers;
const HELPER_BYTES = (reranker.download_mb + verifier.download_mb) * 1e6;

/**
 * Asks a question with stand-ins at the worker boundary: the chat model loads at once, and the helpers
 * report `bytes` received and stay loading.
 */
async function askWhileHelpersLoad(page: Page, bytes: number) {
	for (const origin of [chat.browser.model_host, ...chat.browser.model_cdn_origins]) {
		await page.context().route(`${origin}/**`, (route) => route.abort());
	}
	await page.context().route(/\/workers\/chat-model-worker-[^/]+\.js$/, (route) => route.fulfill({
		contentType: 'text/javascript',
		body: `onmessage = ({ data }) => { if (data.type === 'load') postMessage({ type: 'loaded', revision: null }); };`
	}));
	const report = bytes > 0 ? `postMessage({ type: 'progress', bytes: ${bytes} });` : '';
	await page.context().route(/\/workers\/chat-judge-worker-[^/]+\.js$/, (route) => route.fulfill({
		contentType: 'text/javascript',
		body: `onmessage = () => { ${report} };`
	}));
	const helpersStarted = page.context().waitForEvent('request', (request) =>
		/\/workers\/chat-judge-worker-/.test(request.url()));
	await page.goto('/curious-chat/');
	await page.getByRole('textbox').fill('Why are chip prices rising?');
	await page.getByRole('button', { name: 'Send' }).click();
	await helpersStarted;
}

test('helpers that download nothing show the loading words, not a download', async ({ page }) => {
	await askWhileHelpersLoad(page, 0);

	await expect(page.locator('.trace .line')).toHaveText(new RegExp(chat.browser.step_words.load.join('|')));
});

test('helpers that are downloading show how far they have come', async ({ page }) => {
	await askWhileHelpersLoad(page, HELPER_BYTES / 2);

	await expect(page.locator('.trace .line')).toHaveText(/Downloading once: 50% of/);
});
