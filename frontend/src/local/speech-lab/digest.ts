/** How the local speech page reads one selected digest payload into a listening list. */
import { projectDayValue } from '../../lib/payload/project';
import type { DigestViewItem } from '../../lib/payload/types';

const PUBLISHED_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type SpeechDigestItem = {
	item_id: string;
	title: string;
	summary: string;
	source_name: string | null;
	source_url: string | null;
};

export type SpeechDigest = {
	date: string | null;
	items: SpeechDigestItem[];
	dropped: number;
};

export function isPublishedDate(value: string): boolean {
	if (PUBLISHED_DATE.test(value) === false) return false;
	const instant = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(instant.getTime()) && instant.toISOString().slice(0, 10) === value;
}

export function digestUrl(base: string, date: string): string | null {
	if (!isPublishedDate(date)) return null;
	const parts = PUBLISHED_DATE.exec(date);
	if (parts === null) return null;
	return `${base.replace(/\/+$/, '')}/${parts[1]}/${parts[2]}/${parts[3]}/digest.json`;
}

function speechItem(item: DigestViewItem): SpeechDigestItem | null {
	if (
		typeof item.item_id !== 'string' ||
		item.item_id === '' ||
		typeof item.title !== 'string' ||
		typeof item.summary !== 'string'
	) {
		return null;
	}
	return {
		item_id: item.item_id,
		title: item.title,
		summary: item.summary,
		source_name: typeof item.source_name === 'string' ? item.source_name : null,
		source_url: typeof item.source_url === 'string' ? item.source_url : null
	};
}

export function readSpeechDigest(text: string, expectedDate?: string): SpeechDigest {
	const day = projectDayValue(JSON.parse(text));
	if (
		day.date !== undefined &&
		day.date !== null &&
		typeof day.date === 'string' &&
		expectedDate !== undefined &&
		day.date !== expectedDate
	) {
		throw new Error(`The file contains ${day.date}, not the selected ${expectedDate} edition.`);
	}
	const items = day.items.map(speechItem).filter((item): item is SpeechDigestItem => item !== null);
	const dropped = day.items.length - items.length;
	if (dropped > 0) {
		console.warn(
			`[browser-speech] ${dropped} of ${day.items.length} stories could not be read and were dropped.`
		);
	}
	return {
		date: typeof day.date === 'string' ? day.date : expectedDate ?? null,
		items,
		dropped
	};
}

export function speechText(item: SpeechDigestItem): string {
	const title = item.title.trim();
	const punctuation = /[.!?]$/.test(title) ? '' : '.';
	return `${title}${punctuation} ${item.summary.trim()}`.trim();
}
