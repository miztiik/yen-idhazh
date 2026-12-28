import { JUDGEMENT_TABS } from '$lib/console/judgement/tabs';
import { canaryCatalogue } from '$lib/server/canary-catalogue';
import { chartConfig, committedFloor } from '$lib/server/config';
import { topicTabRecord } from '$lib/server/topic-tab';

export const prerender = true;

export const entries = () => [{ tab: '' }, ...JUDGEMENT_TABS.map(({ id }) => ({ tab: id }))];

export function load({ params }) {
	return {
		chart: chartConfig(), assemblyFloor: committedFloor(), canaries: canaryCatalogue(),
		topics: params.tab === 'topics' ? topicTabRecord() : null
	};
}
