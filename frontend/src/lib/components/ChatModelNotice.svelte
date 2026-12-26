<script lang="ts">
	/** What does a reader need to know about the model before and while it loads? */
	import { base } from '$app/paths';
	import type { HeldChatModel } from '$lib/chat/hold-chat-model.svelte';

	let {
		held,
		runtimeMb,
		searchMb
	}: { held: HeldChatModel; runtimeMb: Record<'webgpu' | 'wasm', number>; searchMb: number } = $props();

	const megabytes = (count: number) => Math.round(count / 1e6);
	const failed = $derived(held.tried.filter((attempt) => attempt.outcome === 'failed').at(-1));
	const crashed = $derived(held.plan.some((planned) => planned.passedOver?.outcome === 'tab_died'));
</script>

<div class="flex flex-col items-start gap-2 text-sm text-text-secondary">
	{#if held.loading}
		<p role="status">
			{held.bytes < held.loading.download_mb * 1e6
				? `Downloading the model: ${megabytes(held.bytes)} of up to ${held.loading.download_mb} MB.`
				: 'Starting the model.'}
		</p>
	{:else if held.next}
		{#if failed}
			<p role="status">{failed.step_id} could not start on this device ({failed.reason}). A smaller model is next.</p>
		{/if}
		<p class="measure">
			A model that runs on this device writes the answers. The first question downloads {held.next.download_mb} MB of
			model (<a class="text-accent underline" href={held.next.licence_url} rel="noreferrer">licence</a>), {runtimeMb[
				held.next.device
			]} MB of model runtime and {searchMb} MB for search. What this browser has kept is not downloaded again.
		</p>
	{:else if held.device && !held.ready}
		<p role="status" class="text-text">
			No model can run on this device. <a class="text-accent underline" href="{base}/archive/">Search the archive</a>
			instead.
		</p>
	{/if}
	{#if crashed}
		<button type="button" class="chat-button" onclick={() => held.retryCrashed()}>Forget the crash and try again</button>
	{/if}
</div>
