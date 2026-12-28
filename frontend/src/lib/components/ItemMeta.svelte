<script lang="ts">
	/** The item's footer: other coverage, listening and the original article. */
	import { base } from '$app/paths';
	import type { FoldedCoverage } from '$lib/day-shape';
	import { storyHref } from '$lib/links';
	import { COVERAGE_NAMES_MAX } from '$lib/payload/project';
	import type { DigestViewItem } from '$lib/payload/types';
	import AskAboutStory from './AskAboutStory.svelte';
	import ReadAloud from './ReadAloud.svelte';
	import SourceLink from './SourceLink.svelte';

	let {
		item,
		onDate,
		stack = [],
		onRead
	}: {
		item: DigestViewItem;
		onDate: string;
		/** The other newsrooms that ran this story, as links this page can reach.
		 * Empty where a card stands alone, and then the count below prints instead. */
		stack?: readonly FoldedCoverage[];
		onRead?: () => void;
	} = $props();

	/** How many of our sources carried this story, as a sentence.
	 *
	 * The wording is the Editor's: `Also covered by N other sources today.` The
	 * only departure is the singular, because at N of 1 that sentence is not
	 * English.
	 *
	 * It is a fact about our feed set and never a claim about the world - we
	 * cannot know who else covered a story, only who we read. Null prints
	 * nothing at all, because a day published before the pass existed recorded
	 * no answer and 0 would be a different claim.
	 *
	 * **Zero also prints nothing, and that is deliberate rather than an oversight.**
	 * It used to print `Only one of our sources carried this.` The Editor read
	 * 2026-09-12 by hand on 2026-09-14 and counted about 95 of 356 items in a
	 * cross-source cluster - 27 percent - where the pass had found 8. So roughly
	 * a quarter of the items carrying that sentence were on the page more than
	 * once and the sentence was false. 2026-09-03 printed it on five cards about
	 * one acquisition while another card on the same page said the story was
	 * covered twice. What the reader loses is the genuine signal that a story is
	 * an exclusive; that is a real loss, and a signal wrong a quarter of the time
	 * is not one. It comes back when recall is measured.
	 */
	function coverage(count: number | null | undefined): string | null {
		if (count === null || count === undefined || count === 0) return null;
		if (count === 1) return 'Also covered by 1 other source today.';
		return `Also covered by ${count} other sources today.`;
	}
	const coverageLine = $derived(coverage(item.also_covered_by));
	/** How many other outlets the stack does not name.
	 *
	 * The stack is capped and it drops a name this page cannot reach, so the count
	 * and the names part company and the difference is owed to the reader - a card
	 * saying two newsrooms on a story five carried is a wrong number, which is the
	 * one thing this whole block exists to avoid. `also_covered_by` counts other
	 * outlets only, so same-outlet pills in `stack` are excluded when computing
	 * the remainder. Never below zero: on a day published before the count existed
	 * it is null, and a stack of two would otherwise print "and -2 more".
	 */
	const inlineStack = $derived(stack.slice(0, COVERAGE_NAMES_MAX));
	const overflowStack = $derived(stack.slice(COVERAGE_NAMES_MAX));
	const inlineOutletCounts = $derived.by(() => {
		const counts = new Map<string, number>();
		for (const entry of inlineStack) {
			counts.set(entry.source_name, (counts.get(entry.source_name) ?? 0) + 1);
		}
		return counts;
	});
	const otherOutletsLinked = $derived(
		new Set(
			stack.filter((other) => other.source_name !== item.source_name).map((other) => other.source_name)
		).size
	);
	const unlinkedMore = $derived(
		Math.max((item.also_covered_by ?? otherOutletsLinked) - otherOutletsLinked, 0)
	);

	/** The newsrooms that ran this same story on an EARLIER day.
	 *
	 * Straight off the item rather than worked out here: the page holds one day,
	 * so a name from another day is one it cannot look up. They join the same
	 * stack, because the reader's question is the same question - who else ran
	 * this - and two stacks would make them answer it twice.
	 *
	 * Each one says the day out loud. An undated name beside today's names would
	 * read as "this ran twice today", which is the false sentence this row exists
	 * to stop, and the date is also what the link goes to.
	 */
	const earlier = $derived(item.also_ran_earlier ?? []);
	const sameOutletOnly = $derived(
		unlinkedMore === 0 &&
			stack.every((other) => other.source_name === item.source_name) &&
			earlier.every((ran) => ran.source_name === item.source_name)
	);

	/** `Friday` inside the week, the plain date past it.
	 *
	 * A weekday is how a person says a day two mornings ago. Past six days it
	 * stops being one - `Tuesday` could be last week or the week before - so the
	 * date takes over, which is the same rule the rail above the title follows.
	 */
	function whenItRan(date: string): string {
		const then = new Date(`${date}T00:00:00Z`);
		if (Number.isNaN(then.getTime())) return date;
		const today = new Date(`${item.published_at ?? date}`);
		const days = Math.round((today.getTime() - then.getTime()) / 86_400_000);
		if (days === 1) return 'yesterday';
		if (days > 1 && days < 7) {
			return then.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
		}
		return then.toLocaleDateString('en-GB', {
			day: 'numeric',
			month: 'short',
			timeZone: 'UTC'
		});
	}
</script>

{#snippet coveragePill(other: FoldedCoverage, inOverflow: boolean)}
	<a
		class="pill pill-today"
		href={storyHref(base, onDate, other.item_id)}
		data-coverage-pill={other.item_id}
		aria-label={other.title ? `${other.source_name}: ${other.title}` : undefined}
	>
		{other.source_name}
		{#if other.disambiguator}
			{@const hiddenWhenClosed =
				!inOverflow &&
				other.source_name !== item.source_name &&
				(inlineOutletCounts.get(other.source_name) ?? 0) <= 1}
			<span class="pill-when" class:when-overflow-only={hiddenWhenClosed}>{other.disambiguator}</span>
		{/if}
	</a>
{/snippet}

<div
	class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-text-secondary"
	data-item-foot
>
	<!-- Names where the page has them, and the bare count where it does not. They
	     answer different questions - who ran it, and how many did - and the names
	     are the more useful answer, so the count only prints where no name can be
	     linked. Every name is a link to OUR page for that newsroom's piece: our
	     summary of it, and its own way out to the original. A reader who wanted the
	     publisher's version is one more click away and a reader who wanted ours has
	     not lost it. -->
	{#if stack.length > 0 || earlier.length > 0}
		<div class="stack" data-item-stack={stack.length}>
			<span class="stack-label">{sameOutletOnly ? 'More from' : 'Also covered by'}</span>
			{#each inlineStack as other (other.item_id)}
				{@render coveragePill(other, false)}
			{/each}
			{#if overflowStack.length > 0}
				<details class="stack-disclosure" data-coverage-disclosure>
					<summary class="pill stack-summary" data-coverage-more={overflowStack.length}>
						<span class="summary-closed">and {overflowStack.length} more</span>
						<span class="summary-open">Show fewer</span>
					</summary>
					<div class="stack-overflow" data-coverage-overflow>
						{#each overflowStack as other (other.item_id)}
							{@render coveragePill(other, true)}
						{/each}
					</div>
				</details>
			{/if}
			{#each earlier as ran (ran.item_id)}
				<a
					class="pill pill-earlier"
					href={storyHref(base, ran.date, ran.item_id)}
					data-earlier-pill={ran.item_id}
				>
					{ran.source_name}
					<span class="pill-when">{whenItRan(ran.date)}</span>
				</a>
			{/each}
			{#if unlinkedMore > 0}
				<span
					class="stack-more"
					data-coverage-more={overflowStack.length === 0 ? unlinkedMore : undefined}
				>
					and {unlinkedMore} {overflowStack.length > 0 ? 'in other sections' : 'more'}
				</span>
			{/if}
		</div>
	{:else if coverageLine}
		<span class="text-text-tertiary" data-item-coverage>{coverageLine}</span>
	{/if}

	<ReadAloud {item} />
	<AskAboutStory date={onDate} itemId={item.item_id} />

	<span class="out"><SourceLink url={item.source_url} {onRead} /></span>
</div>

<style>
	/* The stack reads as one sentence with the mastheads set in it, so it wraps as
	   one thing and keeps its own rhythm inside the footer's flex row. */
	.stack {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		min-inline-size: 0;
		color: var(--color-text-tertiary);
	}

	.stack-label {
		order: 0;
		color: var(--color-text-tertiary);
	}

	.pill-today {
		order: 1;
	}

	.pill-earlier {
		order: 2;
	}

	.stack-more {
		order: 4;
		color: var(--color-text-tertiary);
	}

	/* A masthead, not a button. The hairline is what says it is a thing you can
	   press; the surface is the card's own, so a row of them does not become a row
	   of blocks under a summary. The tap target is the footer's line height plus
	   this padding, which is what a name beside a name can afford - the two
	   controls at the trailing edge are where the 44px targets are. */
	.pill {
		display: inline-flex;
		align-items: center;
		padding: var(--space-1) var(--space-2);
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-full);
		color: var(--color-text-secondary);
		line-height: var(--leading-xs);
	}

	.pill:hover,
	.pill:focus-visible {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}

	.stack-disclosure,
	.stack-overflow {
		display: contents;
	}

	.stack-disclosure[open]::details-content {
		display: contents;
	}

	.stack-disclosure:not([open]) .stack-overflow {
		display: none;
	}

	.stack-summary {
		order: 3;
		list-style: none;
		border-style: dashed;
		border-color: var(--color-rule-strong);
		background: transparent;
		color: var(--color-text-secondary);
		cursor: pointer;
		user-select: none;
	}

	.stack-summary::-webkit-details-marker {
		display: none;
	}

	.stack-summary:hover,
	.stack-disclosure[open] > .stack-summary {
		border-style: solid;
		border-color: var(--color-accent);
		background: var(--tint-accent);
		color: var(--color-accent);
	}

	.stack-disclosure:not([open]) .summary-open,
	.stack-disclosure[open] .summary-closed,
	.stack:has(.stack-disclosure:not([open])) .pill-when.when-overflow-only {
		display: none;
	}

	/* The day inside the pill, set one step down so the masthead still reads as
	   the name. Without it a pill for another day would look like one for this
	   day, and telling a reader a story ran twice today is the false sentence
	   this whole block exists to avoid. */
	.pill-when {
		margin-inline-start: var(--space-1);
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
	}

	/* Pinned rather than merely last: on an item whose two sentences are short
	   the link would otherwise float in the middle of the line, and a reader
	   scanning a page of items is looking for it in one place. */
	.out {
		margin-inline-start: auto;
	}
</style>
