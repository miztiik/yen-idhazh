/** Does the real private builder retain absent, quiet and populated evidence? */
import { expect, test } from './support/door-page';
import { modelRoute } from './support/model-route';

for (const evidence of ['missing', 'quiet', 'populated'] as const) {
	test(`the real private Summaries builder preserves ${evidence} records`, async ({ page }, info) => {
		const fixture = await modelRoute(info.outputPath(`private-${evidence}`), evidence);
		try {
			await page.goto(new URL('console/model/', fixture.origin).href);
			const published = page.locator('[data-source-kind="build"]').filter({ hasText: 'Published-day records' });
			if (evidence !== 'populated') {
				await expect(page.locator('[data-model-cards-empty]')).toHaveAttribute('data-model-cards-empty', evidence);
				await expect(page.locator('[data-model-cards] [data-kpi]')).toHaveCount(0);
				if (evidence === 'quiet') {
					await page.locator('[data-window-preset="1"]').click();
					await expect(published).toHaveAttribute('data-range-from', '2030-06-15');
					await expect(published).toHaveAttribute('data-range-to', '2030-06-15');
					await expect(page.locator('[data-model-cards-empty]')).toHaveAttribute('data-model-cards-empty', 'quiet');
					await expect(page.locator('[data-model-cards]')).toHaveAttribute('data-model-cards-to', '2030-06-14');
					await expect(page.locator('[data-model-cards]')).not.toContainText('No model work');
					await expect(page.locator('[data-model-cards] [data-kpi]')).toHaveCount(0);
				}
			} else {
				// Two score measurements of one published summary remain one distinct card count.
				await expect(page.locator('[data-kpi="Published summaries checked"] [data-kpi-value]')).toHaveText('1');
				await expect(page.locator('[data-model-cards] [data-kpi]')).toHaveCount(7);
				await page.locator('[data-model-table-control] > summary').click();
				await expect(page.locator('[data-instrument="coherence"]')).toHaveCount(0);
				await expect(page.locator('[data-model-table] tbody tr')).toHaveCount(1);
				await expect(page.locator('[data-model-table] tbody td[data-model-cell]').first()).not.toBeEmpty();
				await expect(page.locator('[data-model-cards]')).not.toContainText('Marked "not sure"');
				await expect(page.locator('[data-console-panel-id="doubt-reasons"], [data-console-panel-id="source-doubts"]')).toHaveCount(0);
				await page.locator('[data-window-preset="1"]').click();
				await expect(page.locator('[data-model-cards]')).toHaveAttribute('data-model-cards-from', '2030-06-14');
				await expect(page.locator('[data-model-cards]')).toHaveAttribute('data-model-cards-to', '2030-06-14');
				await expect(published).toHaveAttribute('data-range-to', '2030-06-15');
				await expect(page.locator('[data-kpi="Published summaries checked"] [data-kpi-value]')).toHaveText('1');
			}
		} finally { await fixture.close(); }
	});
}
