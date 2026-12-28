<script lang="ts">
	/** How does a reader ask the digest, and read the answers? */
	import { onMount, tick } from 'svelte';
	import { version } from '$app/environment';
	import { loadDay } from '$lib/assist/day';
	import { DOWNLOAD_MB } from '$lib/assist/loader';
	import { HeldChatJudges } from '$lib/chat/hold-chat-judges.svelte';
	import { HeldChatModel } from '$lib/chat/hold-chat-model.svelte';
	import { Conversation } from '$lib/chat/hold-conversation.svelte';
	import { readPublishedDigest } from '$lib/chat/read-published-digest';
	import { saveChatExport } from '$lib/chat/save-chat-export';
	import ChatAnswer from '$lib/components/ChatAnswer.svelte';
	import ChatComposer from '$lib/components/ChatComposer.svelte';
	import ChatEmptyState from '$lib/components/ChatEmptyState.svelte';
	import ChatGlyph from '$lib/components/ChatGlyph.svelte';
	import ChatModelPicker from '$lib/components/ChatModelPicker.svelte';
	import SiteHeader from '$lib/components/SiteHeader.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { createChatRecorder } from '../../../../packages/curious-chat/src/declare-chat-events';

	let { data } = $props();

	let held = $state.raw<HeldChatModel | null>(null);
	let judges = $state.raw<HeldChatJudges | null>(null);
	let talk = $state.raw<Conversation | null>(null);
	let question = $state('');
	let input: HTMLInputElement | undefined = $state();

	const turns = $derived(talk?.turns ?? []);
	const latest = $derived(turns.at(-1));
	const status = $derived(held?.status ?? { kind: 'reading' as const });
	const canSave = $derived(turns.some((turn) => turn.phase === 'done'));

	onMount(() => {
		// Events stay in this tab; the console is the only place they are written.
		const record = createChatRecorder((event) => console.info(JSON.stringify(event)));
		judges = new HeldChatJudges(data.settings, record);
		held = new HeldChatModel(data.settings, record, {
			webgpu: data.runtimeMb.webgpu + DOWNLOAD_MB,
			wasm: data.runtimeMb.wasm + DOWNLOAD_MB
		}, judges);
		talk = new Conversation(data.settings,
			readPublishedDigest(data.months, data.settings.retrieve.similarity_floor), judges, record);
		void held.read();
		void fillFromStoryLink();
		return () => {
			held?.close();
			judges?.close();
		};
	});

	// Follows an answer as it grows, but not once the reader has scrolled up to read.
	let following = true;
	const growth = () => [turns.length, latest?.phase, latest?.words, latest?.sentences, latest?.memory];
	$effect.pre(() => {
		growth();
		following = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 96;
	});
	$effect(() => {
		growth();
		if (following) scrollToEnd();
	});
	const scrollToEnd = () => window.scrollTo({ top: document.documentElement.scrollHeight });

	/** `furthest` searches as far back as the chat reaches. */
	async function send(text = question, furthest = false) {
		text = text.trim();
		if (!held || !talk || !text || talk.busy || held.loading || !held.target) return;
		// Asking again from an answer leaves what the reader is typing.
		if (text === question.trim()) question = '';
		const turn = talk.open(text);
		await tick();
		scrollToEnd();
		const model = await held.prepare();
		if (!model) {
			talk.drop(turn);
			question ||= text;
			return;
		}
		const answered = await talk.answer(turn, model, {
			limit: held.storiesPerAnswer,
			sentences: held.evidenceSentences,
			mobile: held.device?.mobile ?? false,
			furthest
		});
		if (!answered) {
			talk.drop(turn);
			question ||= text;
		}
		await held.refreshKept();
	}

	function pick(text: string) {
		// A tap on a suggestion never starts a first download; it fills the box beside the size.
		if (status.kind === 'ready' || (status.kind === 'offer' && status.kept)) {
			void send(text);
			return;
		}
		question = text;
		input?.focus();
	}

	/** A story's Ask link names it by address only; the words come from our published day. */
	async function fillFromStoryLink() {
		const [date = '', itemId = ''] = (new URLSearchParams(location.search).get('story') ?? '').split('/');
		if (!itemId) return;
		const title = (await loadDay(date))?.items.find((item) => item.item_id === itemId)?.title;
		if (!title || question !== '') return;
		question = `What happened: ${title}`;
		await tick();
		input?.focus();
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
		content="Ask about the latest stories in {data.ui.site_title}. Answers cite their sources." />
</svelte:head>

<section data-surface="chat" class="chat">
	<SiteHeader title={data.ui.site_title} pageName="Curious chat" chatPage={data.ui.chat_page}>
		{#snippet pageMark()}<ChatGlyph size={18} />{/snippet}
		{#snippet actions()}
			{#if canSave}
				<button
					type="button"
					class="round-button"
					aria-label="Save this conversation"
					title="Save this conversation"
					onclick={save}><Icon id="download" size={14} /></button
				>
			{/if}
		{/snippet}
	</SiteHeader>

	<div class="thread">
		{#if turns.length === 0}
			<ChatEmptyState suggestions={data.settings.suggestions} onpick={pick} />
		{:else}
			{#each turns as turn (turn.id)}
				<ChatAnswer
					{turn}
					helperPercent={judges?.percent ?? null}
					canRecall={!talk?.busy && status.kind === 'ready' && held?.ready?.step.id === turn.writtenBy?.id}
					canAsk={!talk?.busy}
					onrecall={() => held?.ready && talk?.recall(turn, held.ready)}
					onrate={(thumb, reason) => talk?.rate(turn, thumb, reason)}
					onwiden={() => void send(turn.record.question, true)}
					onretry={() => void send(turn.record.question)}
				/>
			{/each}
		{/if}
	</div>

	<ChatComposer
		bind:value={question}
		bind:input
		unavailable={status.kind === 'none'}
		blocked={status.kind === 'none' || status.kind === 'reading'}
		working={(talk?.busy ?? false) || status.kind === 'loading'}
		days={data.settings.window_days}
		onsend={() => void send()}
		onstop={() => (held?.loading ? held.cancel() : talk?.stop())}
	>
		{#if held}<ChatModelPicker {held} />{/if}
	</ChatComposer>
</section>

<style>
	.chat {
		display: flex;
		flex-direction: column;
		min-block-size: 100dvh;
	}
	.thread {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: var(--space-5);
		padding-block: var(--space-4);
	}
	.chat :global(.site-header .round-button) {
		inline-size: 2rem;
		block-size: 2rem;
	}
</style>
