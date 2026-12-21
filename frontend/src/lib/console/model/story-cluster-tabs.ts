/** Declare the five horizontal Console tabs for the StoryClusters workbench. */
import type { RouteTabItem } from '../../components/RouteTabs.svelte';

export type StoryClusterTabId = 'coverage' | 'geometry' | 'guardrails' | 'purity' | 'runtime';

export const DEFAULT_STORY_CLUSTER_TAB: StoryClusterTabId = 'coverage';

export const STORY_CLUSTER_TABS: readonly (RouteTabItem & { readonly id: StoryClusterTabId })[] = [
	{ id: 'coverage', label: 'Coverage & Outlets', icon: 'layers' },
	{ id: 'geometry', label: 'Cohesion & Separation', icon: 'shape-scatter' },
	{ id: 'guardrails', label: 'Crowding & Guardrails', icon: 'shape-flow' },
	{ id: 'purity', label: 'Judge & Purity', icon: 'judgement' },
	{ id: 'runtime', label: 'Lifecycle & Runtime', icon: 'history' }
] as const;

const TAB_IDS = new Set<string>(STORY_CLUSTER_TABS.map((tab) => tab.id));

export function resolveStoryClusterTab(candidate: string | null | undefined): StoryClusterTabId {
	if (typeof candidate === 'string' && TAB_IDS.has(candidate)) {
		return candidate as StoryClusterTabId;
	}
	return DEFAULT_STORY_CLUSTER_TAB;
}
