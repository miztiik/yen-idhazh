import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { plural } from '../src/lib/format';
/**
 * Does the one-click search flow finish with the real encoder?
 *
 * One labelled question is asked here, to prove the browser downloads the
 * encoder and answers it, and one long one, to prove the tab reads a query no
 * further than the runner read the items it is matched against. Whether the
 * right story ranks is an evaluation, and its instrument is
 * `backend/idhazh/evals/retrieval.py`, which runs the same ranking over sixty
 * labelled queries with no browser and no download. A story title asserted here
 * would fail whenever `assist.similarity_floor` is tuned, because a higher floor
 * can leave the question with no results.
 *
 * Keep one real encoder-backed journey and one recovery case for each way a
 * lost download can strand the reader. Do not expand either into model-state,
 * query-corpus or presentation matrices.
 */
const FIXTURES = resolve(process.cwd(), '..', 'tests', 'fixtures');
const WEIGHTS = /\/assist\/models\/.*\.onnx$/;
/** The other file the encoder needs, which the library asks for at the same time. */
const TOKENIZER = /\/assist\/models\/.*\/tokenizer\.json$/;
/** The file the library reads to decide whether the model has a tokenizer at all. */
const TOKENIZER_CONFIG = /\/assist\/models\/.*\/tokenizer_config\.json$/;
/** The second origin, blocked where a case must not reach past this site. */
const SECOND_ORIGIN = 'https://huggingface.co/**';
interface Gold {
    queries: {
        query: string;
    }[];
}
const gold: Gold = JSON.parse(readFileSync(resolve(FIXTURES, 'routing/search-gold.json'), 'utf8'));
const appearance = JSON.parse(readFileSync(resolve(process.cwd(), '..', 'config', 'appearance.json'), 'utf8')) as {
    assist: { result_limit: number };
};
const idhazh = JSON.parse(readFileSync(resolve(process.cwd(), '..', 'config', 'idhazh.json'), 'utf8')) as {
    assist: { max_tokens: number };
};
/** Record the length of every token-id array the tab builds, which is how far it read a query. */
async function watchTokenCounts(page: Page): Promise<() => Promise<number>> {
    await page.addInitScript(() => {
        const counts: number[] = [];
        const from = BigInt64Array.from.bind(BigInt64Array) as (...args: unknown[]) => BigInt64Array;
        Object.assign(window, { tokenCounts: counts });
        BigInt64Array.from = ((...args: unknown[]) => {
            const made = from(...args);
            counts.push(made.length);
            return made;
        }) as typeof BigInt64Array.from;
    });
    return () => page.evaluate(() => Math.max(0, ...(window as unknown as { tokenCounts: number[] }).tokenCounts));
}
/** Record every state sentence the search shows, since most are gone again at once. */
async function watchStateSentences(page: Page): Promise<() => Promise<string[]>> {
    await page.addInitScript(() => {
        const sentences: string[] = [];
        Object.assign(window, { stateSentences: sentences });
        new MutationObserver(() => {
            const text = document.querySelector('[data-search-state]')?.textContent?.trim();
            if (text && sentences.at(-1) !== text) sentences.push(text);
        }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    return () => page.evaluate(() => (window as unknown as { stateSentences: string[] }).stateSentences);
}
/** The one gesture: type the question, press the one button. */
async function ask(page: Page, query: string): Promise<void> {
    await page.fill('#archive-query', query);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
}
/** Wait for the search to finish.
 *
 * The state sentence is the signal, because it is the same sentence a reader
 * watches. It says the download is done once, and only once, the encoder has
 * answered - so a test that waits on it is waiting on what the reader waits on.
 */
async function answered(page: Page): Promise<void> {
    await expect(page.locator('h2').first()).toHaveText('Search results', {
        timeout: 180000
    });
}
test('one click downloads the encoder and answers the question already typed', async ({ page }) => {
    // The gesture this row exists to fix. There used to be a link that enabled a
    // search box, and then a box to type into. A reader wants an answer, not a
    // feature turned on, so the field is there before anything is downloaded and
    // one click pays for the encoder and runs what is already in it.
    const longestRead = await watchTokenCounts(page);
    const states = await watchStateSentences(page);
    const weights: string[] = [];
    page.on('request', (request) => {
        if (WEIGHTS.test(request.url())) weights.push(request.url());
    });
    await page.goto('/archive/');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('#archive-query')).toBeVisible();
    await expect(page.locator('h2').first()).toHaveText('Latest stories');
    const { query } = gold.queries[0]!;
    await ask(page, query);
    await answered(page);
    await expect(page.locator('h2').first()).toHaveText('Search results');
    const scope = page.locator('.answer-heading [data-story-scope]');
    const count = await page.locator('[data-story-list="rows"] > li').count();
    const capped = count >= appearance.assist.result_limit;
    await expect(scope.locator('strong')).toHaveText(plural(count,
        capped ? 'closest match' : 'result', capped ? 'closest matches' : 'results'));
    await expect(scope).toContainText(`for "${query}"`);
    await expect(scope).toContainText('All dates');
    await expect(page.locator('[data-search-block="archive"]')).toHaveCount(0);
    expect(weights, 'the weights crossed the wire twice').toHaveLength(1);
    expect(await states()).toContainEqual(expect.stringMatching(/^Downloading - [\d.]+ MB of \d+ MB\./));

    // The library reads 512 tokens unless the loader caps it at what the items were cut at.
    const long = Array(600).fill('solar').join(' ');
    await ask(page, long);
    await expect(scope).toContainText(`for "${long}"`);
    expect(await longestRead()).toBe(idhazh.assist.max_tokens);
});
test('a failed download offers a way to try again', async ({ page }) => {
    // One flaky connection must not turn the feature off for the rest of the
    // page's life. This is the dead end that used to be permanent.
    //
    // The library asks for the tokenizer and the weights at the same time, so
    // failing only the weights leaves a file still on its way. Holding that file
    // back puts it on the far side of the failure, which is the order a loaded
    // runner reaches on its own: its progress report used to revive the download
    // the reader had just been told did not finish, and take the retry away with
    // it for good. Left to chance that order turned this test red in three of the
    // four CI runs observed on 2026-08-27, `main`'s own commit among them.
    await page.route(SECOND_ORIGIN, (route) => route.abort());
    await page.route(WEIGHTS, (route) => route.fulfill({ status: 500, body: 'no' }));
    await page.route(TOKENIZER, async (route) => {
        await new Promise((wake) => setTimeout(wake, 5000));
        await route.continue();
    });
    await page.goto('/archive/');
    const state = page.locator('[data-search-state]');
    await ask(page, gold.queries[0]!.query);
    await expect(state).toContainText('the download did not finish', { timeout: 120000 });
    // The held file lands in here, and the failure has to still be what a reader
    // is looking at once it has.
    await page.waitForLoadState('networkidle');
    await expect(state, 'a file arriving late revived the failed download').toContainText('the download did not finish');
    await expect(page.locator('[data-search-retry]'), 'the way back went away on its own').toHaveCount(1);
    await page.unroute(WEIGHTS);
    await page.unroute(TOKENIZER);
    await page.locator('[data-search-retry]').click();
    await expect(page.locator('[data-search-stop]'), 'the retry did not restart it').toBeVisible();
    await answered(page);
});
test('a lost tokenizer request does not leave the retry without a tokenizer', async ({ page }) => {
    // The library asks for `tokenizer_config.json` to decide whether the model has
    // a tokenizer, and keeps a failed answer for the life of the page. Without the
    // loader fetching it first, every retry built a search with no tokenizer.
    await page.route(SECOND_ORIGIN, (route) => route.abort());
    await page.route(TOKENIZER_CONFIG, (route) => route.abort());
    await page.goto('/archive/');
    await ask(page, gold.queries[0]!.query);
    await expect(page.locator('[data-search-state]')).toContainText('the download did not finish', { timeout: 120000 });
    await page.unroute(TOKENIZER_CONFIG);
    await page.locator('[data-search-retry]').click();
    await answered(page);
});
