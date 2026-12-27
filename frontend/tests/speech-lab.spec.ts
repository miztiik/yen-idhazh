/** Does the local page turn one digest into a safe list and one voice request? */
import { expect, test } from '@playwright/test';
import { digestUrl, isPublishedDate, readSpeechDigest, speechText } from '../src/local/speech-lab/digest';

test('the local speech page addresses one valid UTC day', () => {
	expect(digestUrl('/public/digest', '2026-12-27')).toBe(
		'/public/digest/2026/12/27/digest.json'
	);
	expect(digestUrl('/public/digest', '../secret')).toBeNull();
	expect(isPublishedDate('2026-02-30')).toBe(false);
});

test('one in-memory digest becomes listening rows without changing its story text', () => {
	const digest = readSpeechDigest(JSON.stringify({
		date: '2026-12-27',
		items: [{
			item_id: 'article-one',
			title: 'A short headline',
			summary: 'One concise summary.',
			source_name: 'Source',
			source_url: 'https://example.test/story'
		}]
	}));
	expect(digest).toEqual({
		date: '2026-12-27',
		dropped: 0,
		items: [{
			item_id: 'article-one',
			title: 'A short headline',
			summary: 'One concise summary.',
			source_name: 'Source',
			source_url: 'https://example.test/story'
		}]
	});
	expect(speechText(digest.items[0])).toBe('A short headline. One concise summary.');
	expect(speechText({ ...digest.items[0], title: 'Already punctuated!' }))
		.toBe('Already punctuated! One concise summary.');
});

test('a selected digest that does not own its UTC date is refused', () => {
	const file = JSON.stringify({
		date: '2026-12-26',
		items: [{ item_id: 'article-one', title: 'Headline', summary: 'Summary.' }]
	});
	expect(() => readSpeechDigest(file, '2026-12-27')).toThrow(
		'The file contains 2026-12-26, not the selected 2026-12-27 edition.'
	);
});
