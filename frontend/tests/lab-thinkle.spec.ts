/** Read the canary day's exchange on the Thinkle page, which the menu leaves out while switched off. */
import { expect, test } from './support/browser';

test('the Thinkle page draws the exchange and keeps the menu quiet while switched off', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });

	await page.goto('/lab/thinkle/');
	const thinkle = page.locator('[data-surface="thinkle"]');
	await expect(thinkle.locator('[data-thinkle-exchange]')).toContainText('The Rule Board promises permits within a day.');
	await expect(thinkle.locator('[data-thinkle-hidden]')).toBeHidden();
	await thinkle.getByText('One more thing').click();
	await expect(thinkle.locator('[data-thinkle-hidden]')).toHaveText('The tent needs its own permit.');
	await expect(thinkle.locator('[data-thinkle-hidden]')).toBeVisible();
	await expect(thinkle.getByRole('link', { name: 'What set this off' })).toHaveAttribute('href', /2026-08-20.*ai-01/);
	await expect(thinkle).toContainText('Satire. Made-up names, written by a computer.');

	await page.getByRole('button', { name: 'Menu' }).click();
	const menu = page.getByRole('navigation', { name: 'Site menu' });
	await expect(menu.getByRole('link', { name: 'Labs', exact: true })).toBeVisible();
	await expect(menu.getByRole('link', { name: 'Thinkle' })).toHaveCount(0);
	expect(errors).toEqual([]);
});
