<script lang="ts">
	/** Switch between light and dark themes, showing the destination glyph.
	 *
	 * The sun offers the light theme while dark is active, and the moon offers
	 * the dark theme while light is active, matching the action label. There is
	 * no `aria-pressed` because this is a two-state theme switch rather than a
	 * pressed mode.
	 */
	import { apply, storedChoice, syncBrowserChrome } from '$lib/theme';
	import type { ThemeChoice } from '$lib/theme';
	import Icon from '$lib/icons/Icon.svelte';
	import { onMount } from 'svelte';

	let { compact = false }: { compact?: boolean } = $props();

	// Dark until the stored choice is read, which matches what the document is
	// already painting.
	let choice = $state<ThemeChoice>('dark');

	onMount(() => {
		choice = storedChoice();
		// The tag in app.html holds the base theme, so a reader who stored light
		// would otherwise sit under dark chrome until they touched the control.
		syncBrowserChrome();
	});

	function toggle() {
		choice = choice === 'dark' ? 'light' : 'dark';
		apply(choice);
	}
</script>

<button
	type="button"
	onclick={toggle}
	class={compact
		? 'theme-toggle-compact'
		: 'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-transparent text-text-tertiary transition-colors hover:border-rule hover:text-accent'}
	aria-label={choice === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme'}
	title={choice === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme'}
	data-theme-toggle
>
	<Icon id={choice === 'dark' ? 'theme-light' : 'theme-dark'} size={compact ? 16 : 16} />
</button>

<style>
	.theme-toggle-compact {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		inline-size: 2rem;
		block-size: 2rem;
		padding: 0;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		color: var(--color-text-secondary);
		cursor: pointer;
		transition:
			border-color var(--dur-fast) var(--ease-standard),
			color var(--dur-fast) var(--ease-standard),
			background var(--dur-fast) var(--ease-standard);
	}

	.theme-toggle-compact::after {
		content: '';
		position: absolute;
		inset: -6px;
	}

	.theme-toggle-compact:hover {
		border-color: var(--color-text-tertiary);
		background: var(--color-surface-raised);
		color: var(--color-text);
	}
</style>
