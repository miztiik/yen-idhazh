import { thinkleSettings } from '$lib/server/config';
import { latestDate } from '$lib/server/payload';
import { publishedThinkles } from '$lib/server/thinkle-pages';
import type { PageServerLoad } from './$types';

export const prerender = true;

export const load: PageServerLoad = () => {
	const { speakers, drawing, drawing_size, drawing_tones, page, page_months } = thinkleSettings();
	const newest = latestDate();
	return {
		speakers, drawing, drawingSize: drawing_size, tones: drawing_tones, words: page, pageLabel: page.title,
		entries: newest === null ? [] : publishedThinkles(newest, page_months)
	};
};
