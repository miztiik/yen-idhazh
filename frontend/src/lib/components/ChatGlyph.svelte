<script lang="ts">
	/** What is the mark of Curious chat? */
	import Icon from '$lib/icons/Icon.svelte';

	let { size = 18 }: { size?: number } = $props();
	const uid = $props.id();
	// Unique per instance, so two marks on a page never share a definition.
	const gradient = `chat-glyph-${uid}`;
</script>

<span class="chat-glyph" style:--chat-glyph-paint="url(#{gradient})">
	<svg width="0" height="0" aria-hidden="true" focusable="false">
		<defs>
			<linearGradient id={gradient} x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
				<stop offset="0" class="from" />
				<stop offset="1" class="to" />
			</linearGradient>
		</defs>
	</svg>
	<Icon id="curious-chat" {size} />
</span>

<style>
	.chat-glyph {
		display: inline-flex;
		flex: none;
	}
	.chat-glyph > svg:first-child {
		position: absolute;
	}
	.from {
		stop-color: var(--chat-glyph-from);
	}
	.to {
		stop-color: var(--chat-glyph-to);
	}
	.chat-glyph :global(.icon) {
		stroke: var(--chat-glyph-paint);
	}
	.chat-glyph :global(.icon [fill='currentColor']) {
		fill: var(--chat-glyph-paint);
	}
</style>
