<script lang="ts">
	/** Do the stories support each sentence of the answer? */
	import ChatStep from '$lib/components/ChatStep.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import type { BrowserChatSettings, TraceMode } from '../../../../packages/curious-chat/src/declare-chat-config';
	import type { CheckedSentence } from '../../../../packages/curious-chat/src/declare-turn-trace';

	let {
		sentences,
		checking,
		listed,
		time = null,
		mode,
		settings
	}: {
		sentences: CheckedSentence[] | null;
		checking: boolean;
		/** The listed sources' story numbers in the prompt. */
		listed: number[];
		/** How long the check has run, or took. */
		time?: string | null;
		mode: TraceMode;
		settings: BrowserChatSettings;
	} = $props();

	const { step_words, step_word_seconds } = $derived(settings);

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
	// The folded step warns with its worst verdict, so a problem is not folded out of sight.
	const worst = $derived(
		claims.some((one) => one.verdict === 'contradicted')
			? 'contradicted'
			: claims.some((one) => one.verdict !== 'supported')
				? 'unconfirmed'
				: null
	);
	function says({ verdict, supporting }: CheckedSentence): string {
		if (verdict === 'contradicted') return 'Contradicted by the stories';
		if (verdict !== 'supported') return 'Not confirmed by the stories';
		const numbers = supporting.filter((number) => listed.includes(number)).sort((a, b) => a - b);
		if (numbers.length === 0) return 'Supported by the stories';
		return `Supported by ${numbers.length === 1 ? 'source' : 'sources'} ${numbers.join(', ')}`;
	}
	const iconOf = (verdict: CheckedSentence['verdict']) =>
		VERDICTS.find((one) => one.verdict === verdict)?.icon ?? 'band-medium';
</script>

{#if checking}
	<ChatStep words={step_words.check} seconds={step_word_seconds} {time} live {mode} />
{:else if claims.length > 0}
	<ChatStep label="Checked: {tally}" {time} icon={worst ? iconOf(worst) : 'shield'} tone={2} warning={worst} {mode}>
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
