/** Does a model that cannot load or answer hand the question to the next one without another tap? */
import { expect, test, type Page } from '@playwright/test';
import chat from '../../config/curious-chat/settings.json' with { type: 'json' };

/** The step ids of the models that failed, in order. */
function failedModels(page: Page): string[] {
	const failed: string[] = [];
	page.on('console', (message) => {
		if (message.type() !== 'info' || !message.text().includes('curious-chat.model.rejected')) return;
		const { data } = JSON.parse(message.text());
		if (data.outcome === 'failed') failed.push(data.step_id);
	});
	return failed;
}

/** Chooses SmolLM2 360M, which Automatic never loads, and asks a question the model must read. */
async function ask(page: Page) {
	await page.goto('/curious-chat/');
	await page.getByRole('button', { name: /Model:/ }).click();
	await page.getByRole('radio', { name: /SmolLM2 360M/ }).check();
	await page.getByRole('textbox').fill(QUESTION);
	await page.getByRole('button', { name: 'Send' }).click();
}

const QUESTION = 'Why are chip prices rising?';

test('a chosen model that cannot load hands the question to Automatic by itself', async ({ page }) => {
	let refused = 0;
	// Every model file is refused, so each load fails and no model ever runs.
	for (const origin of [chat.browser.model_host, ...chat.browser.model_cdn_origins]) {
		await page.context().route(`${origin}/**`, (route) => {
			refused += 1;
			return route.abort();
		});
	}
	const failed = failedModels(page);
	await ask(page);

	await expect.poll(() => failed.at(-1)).toBe('gemma-3-1b-cpu');
	expect(failed[0]).toMatch(/^smollm2-360m-/);
	expect(refused).toBeGreaterThan(0);
	// With nothing left to try, the question is handed back.
	await expect(page.getByText("SmolLM2 360M couldn't run here. Send again to retry.")).toBeVisible();
	await expect(page.getByRole('textbox')).toHaveValue(QUESTION);
});
test('a model that fails while answering hands the question on too', async ({ page }) => {
	for (const origin of [chat.browser.model_host, ...chat.browser.model_cdn_origins]) {
		await page.context().route(`${origin}/**`, (route) => route.abort());
	}
	// A stand-in at the model's boundary: every model loads, and every answer runs out of memory.
	await page.context().route(/\/workers\/chat-model-worker-[^/]+\.js$/, (route) => route.fulfill({
		contentType: 'text/javascript',
		body: `onmessage = ({ data }) => {
			if (data.type === 'load') postMessage({ type: 'loaded', revision: null });
			else if (data.type === 'count') postMessage({ type: 'counted', tokens: 1 });
			else if (data.type === 'reply') postMessage({ type: 'failed', reason: 'out of memory' });
		};`
	}));
	const failed = failedModels(page);
	await ask(page);

	await expect.poll(() => failed.at(-1)).toBe('gemma-3-1b-cpu');
	expect(failed[0]).toMatch(/^smollm2-360m-/);
	// With nothing left to try, the last attempt stays on screen with its error.
	await expect(page.getByText('out of memory')).toBeVisible();
});
