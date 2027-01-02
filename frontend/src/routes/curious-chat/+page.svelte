<script lang="ts">
	/** How does a reader ask the digest, and read the answers? */
	import { onMount, tick } from 'svelte';
	import { version } from '$app/environment';
	import { afterNavigate } from '$app/navigation';
	import { loadDay } from '$lib/assist/day';
	import { DOWNLOAD_MB } from '$lib/assist/loader';
	import { HeldChatJudges } from '$lib/chat/hold-chat-judges.svelte';
	import { HeldChatModel } from '$lib/chat/hold-chat-model.svelte';
	import { Conversation } from '$lib/chat/hold-conversation.svelte';
	import { keepConversation, keptConversation } from '$lib/chat/keep-conversation';
	import { readPublishedDigest } from '$lib/chat/read-published-digest';
	import { saveChatExport } from '$lib/chat/save-chat-export';
	import ChatAnswer from '$lib/components/ChatAnswer.svelte';
	import ChatComposer from '$lib/components/ChatComposer.svelte';
	import ChatEmptyState from '$lib/components/ChatEmptyState.svelte';
	import ChatFollowUps from '$lib/components/ChatFollowUps.svelte';
	import ChatGlyph from '$lib/components/ChatGlyph.svelte';
	import ChatModelPicker from '$lib/components/ChatModelPicker.svelte';
	import SiteHeader from '$lib/components/SiteHeader.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { createChatRecorder } from '../../../../packages/curious-chat/src/declare-chat-events';

	let { data } = $props();

	let held = $state.raw<HeldChatModel | null>(null);
	let judges = $state.raw<HeldChatJudges | null>(null);
	// A kept chat is there from the first paint, so the back button finds the reader's place.
	let talk = $state.raw<Conversation | null>(keptConversation());
	let question = $state('');
	let input: HTMLTextAreaElement | undefined = $state();

	const turns = $derived(talk?.turns ?? []);
	const latest = $derived(turns.at(-1));
	const status = $derived(held?.status ?? { kind: 'reading' as const });
	const lastAnswered = $derived(turns.findLast((turn) => turn.phase === 'done'));
	// Follow-ups sit under the newest answer only, while nothing else is being asked.
	const followable = $derived(
		latest?.phase === 'done' && !talk?.busy && status.kind !== 'loading' ? latest : null
	);

	onMount(() => {
		// Events stay in this tab; the console is the only place they are written.
		const record = createChatRecorder((event) => console.info(JSON.stringify(event)));
		judges = new HeldChatJudges(data.settings, record);
		held = new HeldChatModel(data.settings, record, {
			webgpu: data.runtimeMb.webgpu + DOWNLOAD_MB,
			wasm: data.runtimeMb.wasm + DOWNLOAD_MB
		}, judges);
		talk = keepConversation(() => new Conversation(data.settings,
			readPublishedDigest(data.months, data.settings.retrieve.similarity_floor), record));
		void held.read();
		void fillFromStoryLink();
		return () => {
			talk?.leave();
			held?.close();
			judges?.close();
		};
	});

	// Follows an answer and the steps before it as they grow, but not once the reader has scrolled up to read.
	// The question box grows too, once the model is known.
	let following = true;
	const growth = () => [turns.length, latest?.phase, latest?.answer, latest?.planning, latest?.writing,
		latest?.spans, latest?.checks, latest?.suggesting, latest?.followUps, status.kind];
	$effect.pre(() => {
		growth();
		following = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 96;
	});
	$effect(() => {
		growth();
		// The start screen is read from its top.
		if (following && turns.length > 0) scrollToEnd();
	});
	const scrollToEnd = () => window.scrollTo({ top: document.documentElement.scrollHeight });
	// A link back to a kept chat opens it at the newest turn.
	afterNavigate(({ type }) => {
		if (type === 'link' && turns.length > 0) scrollToEnd();
	});

	// The model and the helpers download once; either shows how far it has come.
	const download = $derived(
		status.kind === 'loading'
			? status
			: judges && judges.percent !== null
				? { percent: judges.percent, mb: judges.downloadMb() }
				: null
	);

	/** `furthest` searches as far back as the chat reaches. */
	async function send(text = question, { furthest = false, followUp = false } = {}) {
		text = text.trim();
		if (!held || !judges || !talk || !text || talk.busy || held.loading || !held.target) return;
		// Asking again from an answer leaves what the reader is typing.
		if (text === question.trim()) question = '';
		let turn = talk.open(text, followUp);
		await tick();
		scrollToEnd();
		for (;;) {
			const model = await held.prepare();
			if (!model) {
				talk.drop(turn);
				question ||= text;
				return;
			}
			const answered = await talk.answer(turn, model, judges, { budget: held.budget, furthest });
			if (!answered) {
				talk.drop(turn);
				question ||= text;
			}
			// A model that failed while answering hands the question to the next one.
			if (!turn.modelFailed || !held.giveUp(model, turn.record.error ?? '')) break;
			talk.drop(turn);
			turn = talk.open(text, followUp);
		}
		await held.refreshKept();
	}

	function pick(text: string, followUp = false) {
		// A tap on a suggestion never starts a first download; it fills the box beside the size.
		if (status.kind === 'ready' || (status.kind === 'offer' && status.kept)) {
			void send(text, { followUp });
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

	function startOver() {
		talk?.clear();
		question = '';
		window.scrollTo({ top: 0 });
		input?.focus({ preventScroll: true });
	}

	function save() {
		if (!held?.device || !talk) return;
		saveChatExport({
			app_build: version,
			app_commit: __APP_COMMIT__,
			model: held.ready?.model ?? null,
			device: held.device,
			load_attempts: held.attempts,
			turns: talk.turns.map((turn) => $state.snapshot(turn.record))
		});
	}
</script>

<svelte:head>
	<title>{data.settings.name} - {data.ui.site_title}</title>
	<meta
		name="description"
		content="{data.settings.tagline}. Ask about the latest stories in {data.ui.site_title}. Answers cite their sources." />
</svelte:head>

<section data-surface="chat" class="chat" class:asked={turns.length > 0}>
	<SiteHeader title={data.ui.site_title} pageName={data.settings.name} chatName={data.ui.chat_name}>
		{#snippet pageMark()}<ChatGlyph size={18} />{/snippet}
		{#snippet actions()}
			<!-- Not while a question is being answered, or waits for its model. -->
			{#if turns.length > 0 && !talk?.busy && status.kind !== 'loading'}
				<button type="button" class="new-chat" title="New chat" onclick={startOver}>
					<Icon id="plus" size={14} /><span>New chat</span>
				</button>
			{/if}
		{/snippet}
	</SiteHeader>

	<div class="thread">
		{#if turns.length === 0}
			<ChatEmptyState tagline={data.settings.tagline} suggestions={data.settings.suggestions} leads={data.leads} onpick={pick} />
		{:else}
			{#each turns as turn (turn.id)}
				<ChatAnswer
					{turn}
					name={data.settings.name}
					{download}
					settings={data.settings}
					canAsk={!talk?.busy}
					onrate={(thumb, reason) => talk?.rate(turn, thumb, reason)}
					onwiden={() => void send(turn.record.question, { furthest: true, followUp: turn.followUp })}
					onretry={() => void send(turn.record.question, { followUp: turn.followUp })}
					onsave={turn === lastAnswered && held?.device ? save : undefined}
				/>
			{/each}
			{#if followable && (followable.suggesting || followable.followUps.length > 0)}
				<ChatFollowUps thinking={followable.suggesting} questions={followable.followUps}
					words={data.settings.step_words.suggest} seconds={data.settings.step_word_seconds}
					onpick={(text) => pick(text, true)} />
			{/if}
		{/if}
	</div>

	<ChatComposer
		bind:value={question}
		bind:input
		unavailable={status.kind === 'none'}
		blocked={status.kind === 'none' || status.kind === 'reading'}
		working={(talk?.busy ?? false) || status.kind === 'loading'}
		placeholder={data.settings.placeholder}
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
	/* The bar runs edge to edge; the thread and the box keep the reading frame. */
	.thread,
	.chat > :global(.dock) {
		inline-size: 100%;
		max-inline-size: var(--frame-reading);
		margin-inline: auto;
		padding-inline: var(--gutter);
	}
	/* Once a question is asked, the answers and the box share one column of reading width. A phone is that
	   column already, and its box runs to the edges. */
	@media (min-width: 640px) {
		.asked .thread,
		.asked :global(.dock) {
			inline-size: min(100%, calc(var(--measure) + 2 * var(--gutter)));
		}
	}
	/* The bar draws its outline and ground only under the pointer. */
	.new-chat {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-1);
		min-inline-size: 2rem;
		block-size: 2rem;
		border: 1px solid;
		border-radius: var(--radius-full);
		color: var(--color-text-secondary);
		padding-inline: var(--space-2);
		font-size: var(--text-xs);
		cursor: pointer;
	}
	/* A phone's bar has room for the mark only; the name stays for a screen reader. */
	@media (max-width: 639px) {
		.new-chat span {
			position: absolute;
			inline-size: 1px;
			block-size: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
	}
</style>
