import { JUDGEMENT_TABS } from '$lib/console/judgement/tabs';
import { canaryCatalogue } from '$lib/server/canary-catalogue';
import { chartConfig, committedFloor } from '$lib/server/config';

export const prerender = true;

export const entries = () => [{ tab: '' }, ...JUDGEMENT_TABS.map(({ id }) => ({ tab: id }))];

export function load() {
	return { chart: chartConfig(), assemblyFloor: committedFloor(), canaries: canaryCatalogue() };
}
