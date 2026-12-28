<script lang="ts">
	/** What leads today, and what is still developing? */
	import type { HotPills } from '$lib/data/load-hot-stories';
	import type { DigestLead } from '$lib/payload/types';
	import type { StoryBoardConfig } from '$lib/server/config';
	import type { Developing as DevelopingStory } from '$lib/stories/describe-developing';
	import type { Story } from '$lib/stories/read-stories';
	import Developing from './Developing.svelte';
	import TopStories from './TopStories.svelte';

	let {
		stories,
		earlier,
		developing,
		leads,
		generatedAt,
		live,
		sectionNames,
		knobs,
		hot
	}: {
		stories: Story[];
		earlier: Story[];
		developing: DevelopingStory[];
		leads: readonly DigestLead[];
		generatedAt: string | null | undefined;
		live: boolean;
		sectionNames: Readonly<Record<string, string>>;
		knobs: StoryBoardConfig;
		hot?: HotPills;
	} = $props();

	/** How tall the closed top story cards are, which the developing column matches on a wide screen. */
	let resting = $state(0);
</script>

<div class="board">
	{#if stories.length > 0}
		<TopStories {stories} {earlier} {leads} {generatedAt} {live} {sectionNames} {knobs} {hot} bind:restingHeight={resting} />
	{/if}
	<Developing stories={developing} {live} room={resting || null} {knobs} {hot} />
</div>

<style>
	.board {
		display: grid;
		align-items: start;
		column-gap: var(--space-4);
		min-inline-size: 0;
	}
	/* Matches frame.breakpoints_px[1]; media queries cannot read CSS tokens. */
	@media (min-width: 1024px) {
		.board {
			grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
		}
	}
</style>
