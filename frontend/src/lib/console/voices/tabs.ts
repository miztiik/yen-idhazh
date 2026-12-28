/** Which address, label and glyph does each Voices tab own? */
import type { IconId } from '../../icons/generated';

/** The first tab keeps the route's own address, so existing links still land on it. */
const VOICES_TABS = [
	{ id: 'voices', label: 'Voices', icon: 'voices', segment: '' },
	{ id: 'classification', label: 'Classification', icon: 'layers', segment: 'classification/' },
	{ id: 'ranking', label: 'Content Curation', icon: 'shape-ranked', segment: 'ranking/' }
] as const satisfies readonly { id: string; label: string; icon: IconId; segment: string }[];

export function voicesTabHref(id: string, base = ''): string {
	const tab = VOICES_TABS.find((entry) => entry.id === id) ?? VOICES_TABS[0];
	return `${base.replace(/\/$/, '')}/console/voices/${tab.segment}`;
}

export function voicesTabs(base = '') {
	return VOICES_TABS.map(({ id, label, icon }) => ({ id, label, icon, href: voicesTabHref(id, base) }));
}
