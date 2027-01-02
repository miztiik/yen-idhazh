/** Map Operations horizontal tabs to clean path segments, icons, and configured panel ids. */
import type { IconId } from '$lib/icons/generated';

export type OperationsTabId = 'publication' | 'corpus' | 'council' | 'gardener' | 'thinkle';

export interface OperationsTab {
	readonly id: OperationsTabId;
	readonly label: string;
	readonly icon: IconId;
	readonly panels: readonly string[];
}

export const OPERATIONS_TABS: readonly OperationsTab[] = [
	{ id: 'publication', label: 'Pages & Live', icon: 'zap', panels: ['pages-publication', 'live-telemetry'] },
	{ id: 'corpus', label: 'Corpus', icon: 'layers', panels: ['corpus-harvester'] },
	{ id: 'council', label: 'Council', icon: 'council', panels: ['council-runs'] },
	{ id: 'gardener', label: 'Gardener', icon: 'gardener-compact', panels: ['gardener-activity', 'ledger-storage', 'ledger-ranking'] },
	{ id: 'thinkle', label: 'Thinkle', icon: 'lab', panels: ['thinkle'] }
];

export const DEFAULT_OPERATIONS_TAB: OperationsTabId = OPERATIONS_TABS[0].id;

export function resolveOperationsTab(value: string | null | undefined): OperationsTabId {
	if (value == null) return DEFAULT_OPERATIONS_TAB;
	const match = OPERATIONS_TABS.find((tab) => tab.id === value);
	return match ? match.id : DEFAULT_OPERATIONS_TAB;
}

/** Resolve the active Operations tab from a path segment, falling back to legacy `?tab=` bookmarks. */
export function resolveOperationsTabFromLocation(
	param: string | null | undefined,
	queryTab: string | null | undefined
): OperationsTabId {
	if (param != null && param !== '') return resolveOperationsTab(param);
	return resolveOperationsTab(queryTab);
}

/** Build the canonical clean path for an Operations tab under the configured base path. */
export function operationsTabHref(tab: OperationsTabId, base = ''): string {
	const prefix = base.replace(/\/$/, '');
	return `${prefix}/console/operations/${tab}/`;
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
