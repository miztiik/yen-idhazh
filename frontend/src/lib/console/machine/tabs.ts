/** Which Hardware panels and existing Console glyphs belong to each static tab? */
import type { IconId } from '../../icons/generated';

export const MACHINE_TABS = [
	{ id: 'runners', label: 'Runners', icon: 'layers', panels: ['platform-mix', 'serving-throughput'] },
	{ id: 'resource-use', label: 'Resource use', icon: 'activity', panels: [
		'task-cpu', 'shard-elapsed', 'processor-use', 'article-cost', 'slower-on-same-work', 'shard-memory'
	] },
	{ id: 'model-performance', label: 'Model performance', icon: 'shape-series', panels: [
		'context-headroom', 'prompt-length-extremes', 'prompt-reuse', 'read-against-written'
	] }
] as const satisfies readonly { id: string; label: string; icon: IconId; panels: readonly string[] }[];

export type MachineTabId = (typeof MACHINE_TABS)[number]['id'];
export const DEFAULT_MACHINE_TAB = MACHINE_TABS[0].id;

// Earlier Hardware links are public addresses, not tunable labels.
const legacyTabs = new Map<string, MachineTabId>([
	['timing', 'resource-use'], ['limits', 'resource-use'], ['model-cost', 'model-performance']
]);
const legacyGroups = new Map([
	['what-the-machine-was-doing', 'runner-placements'],
	['where-the-time-went', 'task-resources'],
	['how-close-to-the-limits', 'task-resources'],
	['what-the-model-spends', 'model-usage']
]);

export function resolveMachineTab(param: string | undefined, legacy: string | null = null): MachineTabId {
	const id = param || legacy;
	return MACHINE_TABS.find((tab) => tab.id === id)?.id ??
		(param || legacy === null ? DEFAULT_MACHINE_TAB : legacyTabs.get(legacy) ?? DEFAULT_MACHINE_TAB);
}

export function machineTabHref(tab: MachineTabId, base = ''): string {
	return `${base.replace(/\/$/, '')}/console/machine/${tab}/`;
}

export function panelsForMachineTab(configured: readonly string[], id: MachineTabId): string[] {
	const tab = MACHINE_TABS.find((entry) => entry.id === id);
	const allowed = new Set<string>(tab?.panels);
	return configured.filter((panel) => allowed.has(panel));
}

export function machineGroupAt(hash: string, groups: readonly { id: string; panels: readonly string[] }[]) {
	const id = hash.slice(1);
	if (!hash.startsWith('#') || id === '') return null;
	const anchor = legacyGroups.get(id) ?? id;
	const group = groups.find((one) => one.id === anchor);
	if (group === undefined) return null;
	const tab = MACHINE_TABS.find((one) => panelsForMachineTab(group.panels, one.id).length > 0);
	return tab === undefined ? null : { tab: tab.id, hash: `#${anchor}` };
}
