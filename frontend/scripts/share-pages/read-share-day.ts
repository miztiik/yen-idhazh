/** What does one named day file hold that a share page is built from? */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { DigestItemIdSchema } from '../../../packages/common-contracts/src/schemas/primitives';

export interface ShareItem {
	item_id: string;
	title: string;
	summary: string;
	source_id: string;
	/** Null when the day records no usable UTC time for this report. */
	published_at: string | null;
	same_story_as: string | null;
	/** Newsrooms over the story's two days, on the kept story; null when not recorded. */
	story_newsrooms: number | null;
}

export interface ShareDay {
	date: string;
	items: ShareItem[];
	/** The leads of the day and of its earlier runs. */
	lead_ids: string[];
}

const UtcInstant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z$/);

const Item = z.object({
	// Checked against the contract because it becomes a directory name (Guardrail #11).
	item_id: z.string().refine((id) => DigestItemIdSchema.safeParse(id).success),
	title: z.string().min(1),
	summary: z.string(),
	source_id: z.string().min(1),
	published_at: z.string().nullish(),
	time_source: z.string().nullish(),
	same_story_as: z.string().nullish(),
	story_newsrooms: z.int().positive().nullish()
});

const Leads = z.array(z.object({ item_id: z.string() })).nullish();

const Day = z.object({ date: z.string(), items: z.array(z.unknown()), leads: Leads, earlier_leads: Leads });

/** One story this cannot read is dropped and counted, never the whole day. */
export function parseShareDay(date: string, raw: unknown): ShareDay {
	const day = Day.parse(raw);
	if (day.date !== date) throw new Error(`the day file for ${date} holds ${day.date}`);
	const items = day.items.flatMap((value) => {
		const item = Item.safeParse(value);
		if (!item.success) return [];
		const { item_id, title, summary, source_id, published_at, time_source, same_story_as, story_newsrooms } = item.data;
		const timed = time_source !== 'unknown' && UtcInstant.safeParse(published_at).success;
		return [{
			item_id, title, summary, source_id, published_at: timed ? published_at! : null,
			same_story_as: same_story_as ?? null, story_newsrooms: story_newsrooms ?? null
		}];
	});
	const dropped = day.items.length - items.length;
	if (dropped > 0) console.warn(`share previews: ${date}: ${dropped} unreadable stories have no page`);
	const lead_ids = [...(day.leads ?? []), ...(day.earlier_leads ?? [])].map((lead) => lead.item_id);
	return { date, items, lead_ids };
}

export function readShareDay(digestRoot: string, date: string): ShareDay {
	const [year, month, day] = date.split('-') as [string, string, string];
	return parseShareDay(date, JSON.parse(readFileSync(join(digestRoot, year, month, day, 'digest.json'), 'utf8')));
}
