<script lang="ts">
	/** Which shared destinations finish a page? */
	import Icon from '$lib/icons/Icon.svelte';
	import { base } from '$app/paths';
	import { dayMonth } from '$lib/format';

	let {
		repoUrl,
		operator = false,
		home = false,
		previousEdition = null
	}: {
		repoUrl: string;
		operator?: boolean;
		home?: boolean;
		previousEdition?: string | null;
	} = $props();

	const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
	// The previous edition is named by its day, which a built page can print without going stale.
	const previousDay = $derived(
		previousEdition === null
			? ''
			: `${WEEKDAYS[new Date(`${previousEdition}T00:00:00Z`).getUTCDay()]} ${dayMonth(previousEdition)}`
	);
</script>

{#snippet sourceCode(iconed: boolean)}
	<a href={repoUrl} target="_blank" rel="noopener noreferrer">
		{#if iconed}<Icon id="source-code" size={14} />{/if}
		<span>Source code</span>
	</a>
{/snippet}

<footer class="site-footer" class:operator data-site-footer>
	<div class="footer-content frame-content">
		<nav class="footer-nav" aria-label="Site">
			{#if operator}
				<div class="footer-links">
					<a href="{base}/"><Icon id="previous-edition" size={14} /> <span>Back to digest</span></a>
					{@render sourceCode(true)}
				</div>
			{:else}
				<ul class="footer-line">
					{#if previousEdition !== null}
						<li><a href="{base}/{previousEdition}/" aria-label="Previous edition, {previousDay}">{previousDay}</a></li>
					{/if}
					<li>
						<a href="{base}/archive/" aria-label={home ? 'Archive & search' : undefined}>
							<span>Archive{#if home}<span class="wide">&nbsp;&amp; search</span>{/if}</span>
						</a>
					</li>
					<li><a href="{base}/console/">Console</a></li>
					<li>{@render sourceCode(false)}</li>
				</ul>
			{/if}
		</nav>
	</div>
</footer>

<style>
	.site-footer {
		margin-block-start: var(--space-6);
		border-block-start: 1px solid var(--color-rule);
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
	}
	.site-footer.operator {
		flex: none;
		margin-block-start: var(--console-group-gap);
		border-block-start-color: var(--color-rule-strong);
		background: var(--color-surface-sunken);
	}
	.footer-content {
		display: flex;
		justify-content: center;
		padding-block: var(--space-2);
	}
	.operator .footer-content {
		justify-content: flex-start;
		padding-block: var(--console-panel-gap);
		padding-inline: calc(var(--gutter) + var(--space-4));
	}
	.footer-nav {
		min-inline-size: 0;
	}
	.footer-line,
	.footer-links {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		column-gap: var(--space-1);
	}
	.footer-links {
		column-gap: var(--space-4);
	}
	.footer-line li {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}
	.footer-line li + li::before {
		content: '\00b7';
		color: var(--color-text-tertiary);
	}
	.footer-nav a {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 2.25rem;
		color: var(--color-text-secondary);
	}
	.footer-nav a:hover {
		color: var(--color-accent-strong);
		text-decoration: underline;
	}
	/* A phone takes the tighter gaps and drops "& search", so the line stays one.
	   Matches frame.breakpoints_px[0]; media queries cannot read CSS tokens. */
	.wide {
		display: none;
	}
	@media (min-width: 640px) {
		.footer-line,
		.footer-line li {
			column-gap: var(--space-2);
		}
		.wide {
			display: inline;
		}
	}
</style>
