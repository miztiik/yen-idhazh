<script lang="ts">
	/** Do the stories support each sentence of the answer? */
	import ChatStep from '$lib/components/ChatStep.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import type { BrowserChatSettings } from '../../../../packages/curious-chat/src/declare-chat-config';
	import type { CheckedSentence } from '../../../../packages/curious-chat/src/declare-turn-trace';

	let {
		sentences,
		checking,
		trace
	}: {
		sentences: CheckedSentence[] | null;
		checking: boolean;
		trace: BrowserChatSettings['trace'];
	} = $props();

	const VERDICTS = [
		{ verdict: 'supported', icon: 'band-high', counted: 'supported' },
		{ verdict: 'unconfirmed', icon: 'band-medium', counted: 'not confirmed' },
		{ verdict: 'contradicted', icon: 'band-low', counted: 'contradicted' }
	] as const;
	const claims = $derived((sentences ?? []).filter((one) => one.claim));
	const tally = $derived(
		VERDICTS.map(({ verdict, counted }) => {
			const count = claims.filter((one) => one.verdict === verdict).length;
			return count > 0 ? `${count} ${counted}` : null;
		})
			.filter((part) => part !== null)
			.join(', ')
	);
	const marks = (numbers: number[]) => numbers.map((number) => `[${number}]`).join(' ');
	function says({ verdict, supporting }: CheckedSentence): string {
		if (verdict === 'supported') return `Supported by ${marks(supporting)}`;
		return verdict === 'contradicted' ? 'Contradicted by the stories' : 'Not confirmed by the stories';
	}
	const iconOf = (verdict: CheckedSentence['verdict']) =>
		VERDICTS.find((one) => one.verdict === verdict)?.icon ?? 'band-medium';
</script>

{#if checking}
	<ChatStep label="Checking each sentence" live mode={trace.checks} />
{:else if claims.length > 0}
	<ChatStep label="Checked: {tally}" mode={trace.checks}>
		<ul>
			{#each claims as claim, at (at)}
				<li class={claim.verdict}>
					<span class="icon"><Icon id={iconOf(claim.verdict)} size={14} /></span>
					<span>
						{claim.text}
						<span class="verdict">
							{says(claim)}{claim.flags.includes('unsupported_number')
								? '. A number here is not in the cited story.'
								: ''}
						</span>
					</span>
				</li>
			{/each}
		</ul>
		<p class="note">A small model did this check; it can be wrong.</p>
	</ChatStep>
{/if}

<style>
	ul {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	li {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		border-radius: var(--radius-sm);
	}
	.icon {
		display: inline-flex;
		padding-block-start: 0.2rem;
	}
	.verdict {
		display: block;
		font-size: var(--text-xs);
	}
	/* The words carry the verdict; the colour only repeats it. */
	.supported .icon,
	.supported .verdict {
		color: var(--band-high);
	}
	.unconfirmed .icon,
	.unconfirmed .verdict {
		color: var(--band-medium);
	}
	.contradicted {
		background: var(--tint-bad);
	}
	.contradicted .icon,
	.contradicted .verdict {
		color: var(--band-low);
	}
	.note {
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
	}
</style>
