<script lang="ts">
	/** How did the nightly judges do: merged stories, planted attacks and the topic tree, a tab each. */
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import GuardrailsObservations from '$lib/console/guardrails/GuardrailsObservations.svelte';
	import { JUDGEMENT_TABS, judgementTabHref, resolveJudgementTab } from '$lib/console/judgement/tabs';
	import { useWindowChoice } from '$lib/console/window-slot';
	import { consoleKnobs, judgeObservationRules, routeConsole } from '$lib/console/route-console';
	import JudgeObservations from '../JudgeObservations.svelte';
	import TopicObservations from '../TopicObservations.svelte';

	let { data } = $props();
	const console = consoleKnobs();
	const configured = routeConsole('judgement');
	const rules = judgeObservationRules(configured.knobs);
	const groupOf = (id: string) => {
		const group = configured.panel_groups.find((one) => one.id === id);
		if (group === undefined) throw new Error(`config/console/judgement.json names no panel group ${id}`);
		return group;
	};

	const presets = console.window_presets;
	const choice = useWindowChoice();
	const windowDays = $derived(choice.days);
	const activeTab = $derived(resolveJudgementTab(page.params.tab));
	const tabs = JUDGEMENT_TABS.map((tab) => ({ ...tab, href: judgementTabHref(tab.id, base) }));
	const groupId = $derived(tabs.find((tab) => tab.id === activeTab)!.group);

	function openTab(id: string) {
		const url = new URL(page.url);
		void goto(`${judgementTabHref(resolveJudgementTab(id), base)}${url.search}`, { noScroll: true, keepFocus: true });
	}
</script>

<svelte:head>
	<title>Judgement &mdash; Console &mdash; {data.ui.site_title}</title>
</svelte:head>

{#if activeTab === 'guardrails'}
	<GuardrailsObservations {windowDays} onWindowChange={choice.select} group={groupOf(groupId)} catalogue={data.canaries}
		chart={data.chart} {tabs} onTabSelect={openTab} />
{:else if activeTab === 'topics' && data.topics !== null}
	<TopicObservations {windowDays} onWindowChange={choice.select} group={groupOf(groupId)} record={data.topics}
		chart={data.chart} {tabs} onTabSelect={openTab} />
{:else if activeTab === 'similarity'}
	<JudgeObservations {windowDays} {presets} onWindowChange={choice.select} group={groupOf(groupId)} {rules}
		knobs={console} chart={data.chart} assemblyFloor={data.assemblyFloor} {tabs} onTabSelect={openTab} />
{/if}
