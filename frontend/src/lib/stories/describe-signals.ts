/** What one time signal and one reason tag does a top story earn? */
import type { IconId } from '../icons/generated';
import type { DigestLead } from '../payload/types';
import type { Report } from './read-stories';

const HOUR_MS = 3_600_000;

export interface Signal {
	kind: 'just-in' | 'unfolding';
	/** The instant the signal speaks of. */
	at: string;
}

/** Only the current edition signals: "new" and "still moving" are false once a day is past. */
export function storySignal(input: {
	lead: DigestLead;
	/** Every lead of the day, earlier ones included, to tell a later joiner from the first set. */
	leads: readonly DigestLead[];
	reports: readonly Report[];
	generatedAt: string | null | undefined;
	live: boolean;
	justInHours: number;
	unfoldingHours: number;
}): Signal | null {
	const { lead, leads, reports, generatedAt, live, justInHours, unfoldingHours } = input;
	const end = Date.parse(generatedAt ?? '');
	if (!live || Number.isNaN(end)) return null;
	const within = (at: string, hours: number) => end - Date.parse(at) <= hours * HOUR_MS;

	const led = lead.first_led_at ?? null;
	const first = leads.map((one) => one.first_led_at ?? '').filter(Boolean).sort()[0];
	// A null time means "already leading before times were recorded", so any recorded one came later.
	const joinedLater = led !== null && (leads.some((one) => !one.first_led_at) || (first !== undefined && led > first));
	if (joinedLater && within(led, justInHours)) return { kind: 'just-in', at: led };

	const latest = reports.map((report) => report.time ?? '').sort().at(-1);
	if (latest && within(latest, unfoldingHours)) return { kind: 'unfolding', at: latest };
	return null;
}

export interface ReasonTag {
	icon: IconId;
	/** The glyph tone slot. */
	tone: number;
	text: string;
	title: string;
}

/** Why a story leads when it is not its coverage alone; coverage the card already shows. */
export function reasonTag(lead: DigestLead, sectionName: string | null): ReasonTag | null {
	const title = lead.reason;
	const subject = lead.reason_subject ?? null;
	switch (lead.reason_kind) {
		case 'watchlist':
			return subject ? { icon: 'watch', tone: 1, text: `Watching ${subject}`, title } : null;
		case 'shared-subject':
			return subject ? { icon: 'focus', tone: 6, text: `${subject} in focus`, title } : null;
		case 'desk-fallback':
			return sectionName ? { icon: 'desk-lead', tone: 4, text: `${sectionName} lead`, title } : null;
		default:
			return null;
	}
}
