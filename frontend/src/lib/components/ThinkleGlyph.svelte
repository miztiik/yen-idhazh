<script lang="ts">
	/** What is Thinkle's mark? A square of its own drawing. */
	import { base } from '$app/paths';

	let { size = 20 }: { size?: number } = $props();

	const [left, top, side] = __THINKLE__.icon_crop;
	const [width, height] = __THINKLE__.drawing_size;
	const scale = $derived(size / side);
</script>

<span class="mark" style:inline-size="{size}px" style:block-size="{size}px" aria-hidden="true">
	<img src="{base}/thinkle/{__THINKLE__.drawing}" alt="" width={width * scale} height={height * scale}
		style:margin-inline-start="{-left * scale}px" style:margin-block-start="{-top * scale}px" loading="lazy" />
</span>

<style>
	.mark {
		display: inline-block;
		flex: none;
		overflow: hidden;
		border-radius: var(--radius-sm);
	}
	img { display: block; max-inline-size: none; }
</style>
