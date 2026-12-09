/** Map Operations horizontal tabs to URL query parameters and configured panel ids. */

export type OperationsTabId = 'publication' | 'corpus' | 'council' | 'gardener';

export interface OperationsTab {
	readonly id: OperationsTabId;
	readonly label: string;
	readonly panels: readonly string[];
}

export const OPERATIONS_TABS: readonly OperationsTab[] = [
	{ id: 'publication', label: 'Pages & Live', panels: ['pages-publication', 'live-telemetry'] },
	{ id: 'corpus', label: 'Corpus', panels: ['corpus-harvester'] },
	{ id: 'council', label: 'Council', panels: ['council-runs'] },
	{ id: 'gardener', label: 'Gardener', panels: ['gardener-activity'] }
];

export const DEFAULT_OPERATIONS_TAB: OperationsTabId = OPERATIONS_TABS[0].id;

export function resolveOperationsTab(value: string | null | undefined): OperationsTabId {
	if (value == null) return DEFAULT_OPERATIONS_TAB;
	const match = OPERATIONS_TABS.find((tab) => tab.id === value);
	return match ? match.id : DEFAULT_OPERATIONS_TAB;
}

export function operationsTabLabel(tab: OperationsTabId): string {
	return OPERATIONS_TABS.find((entry) => entry.id === tab)?.label ?? OPERATIONS_TABS[0].label;
}

/** Preserve configured panel order while keeping only the active tab's panels mounted. */
export function panelsForOperationsTab(
	configuredPanels: readonly string[],
	tab: OperationsTabId
): string[] {
	const allowed = new Set(OPERATIONS_TABS.find((entry) => entry.id === tab)?.panels ?? []);
	return configuredPanels.filter((panel) => allowed.has(panel));
}
