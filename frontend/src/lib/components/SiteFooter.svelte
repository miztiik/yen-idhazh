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
		{#if iconed}<span class="glyph code"><Icon id="source-code" size={16} /></span>{/if}
		<span>Source code</span>
	</a>
{/snippet}

<footer class="site-footer" class:operator data-site-footer>
	<div class="footer-content frame-content">
		<nav class="footer-nav" aria-label="Site">
			{#if operator}
				<div class="footer-links">
					<a href="{base}/"><Icon id="go-back" size={14} /> <span>Back to digest</span></a>
					{@render sourceCode(true)}
				</div>
			{:else}
				<ul class="footer-line">
					{#if previousEdition !== null}
						<li>
							<a href="{base}/{previousEdition}/" aria-label="Day before, {previousDay}" title={previousDay}>
								<span class="glyph before"><Icon id="previous-edition" size={16} /></span>
								<span>Day before</span>
							</a>
						</li>
					{/if}
					<li>
						<a href="{base}/archive/" aria-label={home ? 'Archive & search' : undefined}>
							<span class="glyph archive"><Icon id="archive" size={16} /></span>
							<span>Archive</span>
						</a>
					</li>
					<li>
						<a href="{base}/console/">
							<span class="glyph console"><Icon id="console" size={16} /></span>
							<span>Console</span>
						</a>
					</li>
					<li>
						<a href="{base}/docs/" rel="external">
							<span class="glyph docs"><Icon id="docs" size={16} /></span>
							<span>Docs</span>
						</a>
					</li>
					<li>{@render sourceCode(true)}</li>
				</ul>
			{/if}
		</nav>
	</div>
</footer>

<style>
	.site-footer {
		position: relative;
		margin-block-start: var(--space-6);
		border-block-start: 1px solid var(--color-rule);
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
	}
	.site-footer:not(.operator)::before {
		content: '';
		position: absolute;
		inset: -1px 0 auto;
		block-size: 1px;
		background: var(--gradient-wordmark);
		opacity: 0.5;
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
		padding-block: var(--space-1);
	}
	.operator .footer-content {
		justify-content: flex-start;
		padding-block: var(--console-panel-gap);
		padding-inline: calc(var(--gutter) + var(--space-4));
	}
	.footer-nav {
		min-inline-size: 0;
	}
	/* A phone shows equal columns, glyph over word; a wider screen one centred line. */
	.footer-line {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: minmax(0, 1fr);
	}
	.site-footer:not(.operator) .footer-nav {
		inline-size: 100%;
	}
	.footer-links {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		column-gap: var(--space-4);
	}
	.footer-nav a {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		min-block-size: 2.25rem;
		border-radius: var(--radius-lg);
		color: var(--color-text-secondary);
		white-space: nowrap;
	}
	.footer-line a {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-block-size: 2.75rem;
		font-size: var(--text-xs);
		font-weight: 600;
	}
	.footer-line a:hover {
		background: var(--tint-accent);
		color: var(--color-text);
	}
	.footer-links a:hover {
		color: var(--color-accent-strong);
		text-decoration: underline;
	}
	.glyph {
		display: inline-flex;
	}
	.before {
		color: var(--glyph-tone-3);
	}
	.archive {
		color: var(--glyph-tone-1);
	}
	.console {
		color: var(--glyph-tone-2);
	}
	.docs {
		color: var(--glyph-tone-0);
	}
	.code {
		color: var(--glyph-tone-7);
	}
	/* Matches frame.breakpoints_px[0]; media queries cannot read CSS tokens. */
	@media (min-width: 640px) {
		.site-footer:not(.operator) .footer-nav {
			inline-size: auto;
		}
		.footer-line {
			display: flex;
			justify-content: center;
			gap: var(--space-1);
		}
		.footer-line a {
			flex-direction: row;
			gap: var(--space-2);
			min-block-size: 2.25rem;
			padding-inline: var(--space-4);
			font-size: var(--text-sm);
		}
	}
</style>
