<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { version } from '$app/environment';
	import { DOWNLOAD_MB } from '$lib/assist/loader';
	import { HeldChatModel } from '$lib/chat/hold-chat-model.svelte';
	import { Conversation } from '$lib/chat/hold-conversation.svelte';
	import { readPublishedDigest } from '$lib/chat/read-published-digest';
	import { saveChatExport } from '$lib/chat/save-chat-export';
	import ChatAnswer from '$lib/components/ChatAnswer.svelte';
	import ChatModelNotice from '$lib/components/ChatModelNotice.svelte';
	import { createChatRecorder } from '../../../../packages/digest-chat/src/declare-chat-events';

	let { data } = $props();

	let held = $state.raw<HeldChatModel | null>(null);
	let talk = $state.raw<Conversation | null>(null);
	let question = $state('');
	let composer: HTMLFormElement | undefined = $state();

	const busy = $derived((talk?.busy ?? false) || held?.loading != null);
	const label = $derived.by(() => {
		if (held?.loading) return 'Loading the model';
		if (talk?.busy) return 'Answering';
		if (held && !held.ready && held.next) return `Download ${held.next.download_mb} MB and ask`;
		return 'Ask';
	});

	onMount(() => {
		// Events stay in this tab; the console is the only place they are written.
		const record = createChatRecorder((event) => console.info(JSON.stringify(event)));
		held = new HeldChatModel(data.settings, record);
		talk = new Conversation(data.settings, readPublishedDigest(data.months, data.similarityFloor), record);
		void held.read();
		return () => held?.close();
	});

	async function ask(event: SubmitEvent) {
		event.preventDefault();
		if (!held || !talk || busy) return;
		if (!held.ready && !(held.next && (await held.load(held.next)))) return;
		const text = question.trim();
		if (!text || !held.ready) return;
		question = '';
		const answered = talk.ask(text, held.ready.worker, held.storiesPerAnswer, held.ready.model.id);
		await tick();
		composer?.scrollIntoView({ block: 'end', behavior: 'smooth' });
		await answered;
	}

	function save() {
		if (!held?.device || !talk) return;
		saveChatExport({
			app_build: version,
			model: held.ready?.model ?? null,
			device: held.device,
			load_attempts: held.attempts,
			turns: talk.turns.map((turn) => $state.snapshot(turn.record))
		});
	}
</script>

<svelte:head>
	<title>Curious chat - {data.ui.site_title}</title>
	<meta
		name="description"
		content="Ask about the stories in {data.ui.site_title}. A model on your device answers from them and cites each one." />
</svelte:head>

<section data-surface="reading" class="mt-6 flex flex-col gap-4">
	<header class="flex flex-col gap-2">
		<h1 class="text-3xl font-semibold text-text">Curious chat</h1>
		<p class="measure text-text-secondary">
			Ask about the stories in this digest. A model on your device answers from them and cites each one. What you type
			stays on your device.
		</p>
	</header>

	{#each talk?.turns ?? [] as turn (turn.id)}
		<ChatAnswer
			{turn}
			canRecall={!busy && held?.ready != null}
			onrecall={() => held?.ready && talk?.recall(turn, held.ready.worker)}
			onrate={(thumb, reason) => talk?.rate(turn, thumb, reason)}
		/>
	{/each}

	{#if held}
		<ChatModelNotice {held} runtimeMb={data.runtimeMb} searchMb={DOWNLOAD_MB} />
	{/if}

	<form bind:this={composer} class="flex flex-wrap gap-2" onsubmit={ask}>
		<label class="sr-only" for="chat-question">Your question</label>
		<input
			id="chat-question"
			class="min-w-0 flex-1 rounded-lg border border-rule-strong bg-surface px-3 py-2 text-text"
			bind:value={question}
			placeholder="Ask about the last {data.settings.window_days} days, or name a date"
			autocomplete="off"
		/>
		<button
			type="submit"
			class="chat-button"
			disabled={busy || !held || (!held.ready && !held.next)}>{label}</button
		>
		{#if talk?.busy}
			<button type="button" class="chat-button" onclick={() => talk?.stop()}>Stop</button>
		{/if}
	</form>

	{#if talk && talk.turns.length > 0}
		<div><button type="button" class="chat-button" onclick={save}>Save this conversation</button></div>
	{/if}
</section>
