/** Map Voices horizontal tabs to clean path segments, shared by the three routes that draw them. */
import type { RouteTabItem } from '../../components/RouteTabs.svelte';

export type VoicesTabId = 'voices' | 'classification';

interface VoicesTab {
	readonly id: VoicesTabId;
	readonly label: string;
	readonly segment: string;
}

/** The existing Voices page keeps its own address, so it carries no path segment. */
const VOICES_TABS: readonly VoicesTab[] = [
	{ id: 'voices', label: 'Voices', segment: '' },
	{ id: 'classification', label: 'Classification', segment: 'classification/' }
];

/** The clean path of a tab under the configured base path; an unknown id lands on the Voices tab. */
export function voicesTabHref(id: string, base = ''): string {
	const tab = VOICES_TABS.find((entry) => entry.id === id) ?? VOICES_TABS[0];
	return `${base.replace(/\/$/, '')}/console/voices/${tab.segment}`;
}

export function voicesTabs(base = ''): readonly RouteTabItem[] {
	return VOICES_TABS.map(({ id, label }) => ({ id, label, href: voicesTabHref(id, base) }));
}
