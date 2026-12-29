<script lang="ts">
	/** What is being read aloud, and which controls drive it? */
	import { untrack } from 'svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { readingKey } from '$lib/speech/name-reading-key';
	import type { ReadAlong } from '$lib/speech/read-along';
	import type { ReadingState, StoryReader } from '$lib/speech/read-stories-aloud';
	import { shareOfSentence } from '$lib/speech/share-of-sentence';
	import type { BrowserSpeechConfig } from '@idhazh/common-contracts/config-files/browser-speech-config';
	import Notice from './Notice.svelte';
	import SentenceRing from './SentenceRing.svelte';
	import SentenceWave from './SentenceWave.svelte';
	import SourceMark from './SourceMark.svelte';
	import VoiceMenu from './VoiceMenu.svelte';

	const HINT_KEY = 'idhazh-listen-hint';

	let { reader, config, readAlong }: { reader: StoryReader; config: BrowserSpeechConfig; readAlong?: ReadAlong } =
		$props();

	let reading = $state.raw<ReadingState | null>(null);
	let notice = $state('');
	let away = $state(false);
	let dock: HTMLElement | undefined = $state();

	$effect(() => {
		const unsubscribe = reader.subscribe((next) => (reading = next));
		return () => void unsubscribe();
	});
	$effect(() => readAlong?.subscribe((next) => (away = next)));

	const story = $derived(reading && reading.story !== null ? reader.stories()[reading.story] : null);
	const queue = $derived(
		reading ? reader.stories().flatMap((item, index) => (item.available?.() === false ? [] : [index])) : []
	);
	const place = $derived(reading?.story != null ? queue.indexOf(reading.story) : -1);
	const name = (id: string) => config.voices.find((voice) => voice.id === id)?.label ?? id;
	const downloading = $derived(
		reading?.download && [reading.voice, reading.choice].includes(reading.download.voice) ? reading.download : null
	);
	const waiting = $derived(reading?.status === 'loading' && downloading?.voice === reading.voice);
	const percent = $derived(
		downloading && downloading.total > 0 ? Math.round((downloading.received / downloading.total) * 100) : null
	);
	const held = $derived(reading?.status === 'between' && !reading.autoAdvance);
	const message = $derived.by(() => {
		if (!reading) return null;
		if (reading.error === 'offline') return "You're offline. Connect once to get the voice.";
		if (reading.error === 'download') return "The voice didn't download.";
		if (reading.error === 'speech') return 'Reading stopped.';
		if (downloading) {
			const size = downloading.total > 0 ? ` (${Math.round(downloading.total / 1e6)} MB, first time only)` : '';
			const what = waiting ? 'the voice' : name(downloading.voice);
			return `Getting ${what}${size}${percent === null ? '' : ` ${percent}%`}`;
		}
		if (reading.status === 'ended') return "That's every story on this page.";
		if (held && reading.upNext !== null) return `Next: ${reader.stories()[reading.upNext]?.title}`;
		return null;
	});
	const action = $derived.by(() => {
		if (reading?.error) return { label: 'Try again', run: reader.retry };
		if (reading?.status === 'ended') return { label: 'Play again', run: reader.resume };
		if (held) return { label: 'Next story', run: reader.nextStory };
		return null;
	});
	const sentence = $derived(reading?.sentences[reading.sentence]);
	// How far the line fills when there is no wave to measure.
	const reached = $derived(
		waiting ? (percent ?? 0) / 100 : reading?.word && sentence ? reading.word.to / sentence.text.length : 0
	);
	const share = (still: boolean) => shareOfSentence(still ? null : reader.heard(), reading);

	const unavailable = $derived(reading?.unavailable ?? null);
	// Only a new failure raises the toast; later updates must not reopen a closed one.
	$effect(() => {
		if (!unavailable) return;
		const voice = untrack(() => reading!.voice);
		notice = `Couldn't get ${name(unavailable)}. Still reading with ${name(voice)}.`;
	});

	const fallback = $derived(reading?.fallback ?? null);
	$effect(() => {
		if (!fallback || fallback === 'unsupported') return;
		const why = { offline: "You're offline. ", download: "The voice didn't download. ", speech: '' }[fallback];
		notice = `${why}Reading with your browser's voice.`;
	});

	// Said once per device, the first time the player opens.
	const open = $derived(story !== null);
	$effect(() => {
		if (!open || !readAlong) return;
		try {
			if (localStorage.getItem(HINT_KEY)) return;
			localStorage.setItem(HINT_KEY, 'shown');
		} catch {
			return;
		}
		notice = `${window.matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click'} any sentence to jump there.`;
	});

	// The page makes room for the dock, and floating controls sit above it.
	$effect(() => {
		if (!dock) return;
		const measured = dock;
		const root = document.documentElement;
		const measure = () =>
			root.style.setProperty('--listen-dock-top', `${Math.ceil(window.innerHeight - measured.getBoundingClientRect().top)}px`);
		const observer = new ResizeObserver(measure);
		observer.observe(measured);
		window.addEventListener('resize', measure);
		return () => {
			observer.disconnect();
			window.removeEventListener('resize', measure);
			root.style.removeProperty('--listen-dock-top');
		};
	});

	function onkeydown(event: KeyboardEvent) {
		if (!story) return;
		const key = readingKey(event);
		if (!key) return;
		event.preventDefault();
		if (key === 'toggle') reader.toggle();
		else if (key === 'previous-sentence') reader.previousSentence();
		else if (key === 'next-sentence') reader.nextSentence();
		else if (key === 'previous-story') reader.previousStory();
		else if (key === 'next-story') reader.nextStory();
		else if (key === 'slower') reader.stepRate(-1);
		else if (key === 'faster') reader.stepRate(1);
		else reader.stop();
	}
</script>

<svelte:window {onkeydown} />

<Notice text={notice} onClose={() => (notice = '')} />

{#if reading && story}
	<div class="dock-frame">
		<section class="dock" aria-label="Listening player" data-listen-dock bind:this={dock}>
			<div class="wave-row">
				<SentenceWave
					heard={reader.heard}
					moment="{reading.story}:{reading.sentence}:{reading.status}"
					running={reading.status === 'playing'}
					{reached}
				/>
			</div>
			<div class="now">
				<SourceMark name={story.byline ?? story.title} sourceId={story.sourceId ?? story.byline ?? story.id} />
				<div class="text">
					{#if message}
						<p class="message" role={downloading ? undefined : 'status'}>{message}</p>
					{:else if away && readAlong}
						<button type="button" class="back" onclick={readAlong.back}>
							<span class="title">{story.title}</span>
							<span class="place"><Icon id="go-top" size={12} /> Back to reading</span>
						</button>
					{:else}
						<p class="title">{story.title}</p>
						<p class="place">{place < 0 ? (story.byline ?? '') : `Story ${place + 1} of ${queue.length}`}</p>
					{/if}
				</div>
			</div>

			<div class="transport">
				{#if action}
					<button type="button" class="action" onclick={action.run}>{action.label}</button>
				{:else}
					<button type="button" class="round wide" aria-label="Previous story" disabled={waiting} onclick={reader.previousStory}>
						<Icon id="skip-back" size={20} />
					</button>
					<button type="button" class="round" aria-label="Say that again" disabled={waiting} onclick={reader.previousSentence}>
						<Icon id="rotate-ccw" size={20} />
					</button>
					<span class="play-ring">
						<button type="button" class="play" aria-label={reading.wantsPlay ? 'Pause' : 'Play'} disabled={waiting} onclick={reader.toggle}>
							<Icon id={reading.wantsPlay ? 'pause' : 'play'} size={20} />
						</button>
						{#if !waiting && reading.sentences.length > 0}
							<SentenceRing
								diameter={48}
								count={reading.sentences.length}
								at={reading.sentence}
								running={reading.status === 'playing'}
								{share}
							/>
						{/if}
					</span>
					<button type="button" class="round" aria-label="Next story" disabled={waiting} onclick={reader.nextStory}>
						<Icon id="skip-forward" size={20} />
					</button>
				{/if}
			</div>

			<div class="extras">
				<div class="speed" role="group" aria-label="Speed">
					<button type="button" class="step" aria-label="Slower" disabled={reading.rate === config.rates[0]} onclick={() => reader.stepRate(-1)}>
						<Icon id="minus" size={14} />
					</button>
					<select aria-label="Reading speed" value={reading.rate} onchange={(event) => reader.setRate(Number(event.currentTarget.value))}>
						{#each config.rates as rate (rate)}
							<option value={rate}>{rate}x</option>
						{/each}
					</select>
					<button type="button" class="step" aria-label="Faster" disabled={reading.rate === config.rates.at(-1)} onclick={() => reader.stepRate(1)}>
						<Icon id="plus" size={14} />
					</button>
				</div>
				{#if fallback !== 'unsupported'}
					<VoiceMenu {reading} {config} onchoose={reader.chooseVoice} />
				{/if}
			</div>

			<div class="end">
				<button type="button" class="auto" role="switch" aria-checked={reading.autoAdvance} onclick={() => reader.setAutoAdvance(!reading!.autoAdvance)}>
					<span>Autoplay</span>
					<span class="track" aria-hidden="true"></span>
				</button>
				<button type="button" class="round" aria-label="Close player" onclick={reader.stop}>
					<Icon id="forget" size={18} />
				</button>
			</div>
		</section>
	</div>
{/if}

<style>
	:global(html) {
		scroll-padding-block-end: var(--listen-dock-top, 0px);
	}
	:global(body) {
		padding-block-end: var(--listen-dock-top, 0px);
	}
	.dock-frame {
		position: fixed;
		inset-inline: 0;
		inset-block-end: calc(var(--space-2) + env(safe-area-inset-bottom));
		z-index: 30;
		display: flex;
		justify-content: center;
		padding-inline: var(--space-2);
		pointer-events: none;
		container-type: inline-size;
	}
	.dock {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		grid-template-areas: 'wave wave wave' 'now now end' 'transport extras extras';
		gap: var(--space-2);
		align-items: center;
		inline-size: 100%;
		max-inline-size: 52rem;
		padding: var(--space-2);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-xl);
		background: var(--color-surface-raised);
		box-shadow: var(--shadow-dock);
		color: var(--color-text);
		pointer-events: auto;
		animation: rise var(--dur-base) var(--ease-standard);
	}
	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(1rem);
		}
	}
	.wave-row {
		grid-area: wave;
		min-inline-size: 0;
		padding-inline: var(--space-2);
	}
	.now {
		grid-area: now;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-inline-size: 0;
		padding-inline-start: var(--space-1);
	}
	.text {
		min-inline-size: 0;
	}
	.title,
	.place,
	.message {
		margin: 0;
	}
	.title,
	.place {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.title,
	.message {
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
		font-weight: 600;
	}
	.message {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}
	.place {
		color: var(--color-text-secondary);
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
		font-variant-numeric: tabular-nums;
	}
	.back {
		display: block;
		max-inline-size: 100%;
		padding: 0;
		border: 0;
		background: transparent;
		color: inherit;
		text-align: start;
	}
	.back span {
		display: block;
	}
	.back .place {
		color: var(--color-accent-strong);
	}
	.transport {
		grid-area: transport;
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}
	.extras {
		grid-area: extras;
		display: flex;
		align-items: center;
		justify-self: end;
		gap: var(--space-2);
	}
	.end {
		grid-area: end;
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}
	button {
		cursor: pointer;
	}
	button:disabled {
		cursor: default;
		opacity: 0.4;
	}
	.round,
	.play,
	.step {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 0;
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--color-text);
	}
	.round {
		inline-size: 2.5rem;
		block-size: 2.75rem;
	}
	.round:hover:not(:disabled),
	.step:hover:not(:disabled) {
		color: var(--color-accent-strong);
		background: var(--color-tint-accent);
	}
	.wide {
		display: none;
	}
	.play-ring {
		position: relative;
		display: inline-flex;
		margin-inline: var(--space-1);
	}
	.play {
		inline-size: 3rem;
		block-size: 3rem;
		background: var(--color-accent);
		color: var(--color-on-accent);
	}
	.action {
		min-block-size: 2.75rem;
		padding-inline: var(--space-4);
		border: 0;
		border-radius: var(--radius-full);
		background: var(--color-accent);
		color: var(--color-on-accent);
		font-weight: 600;
	}
	.speed {
		display: flex;
		align-items: center;
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-full);
	}
	.step {
		inline-size: 1.75rem;
		block-size: 2.75rem;
	}
	select {
		min-block-size: 2.5rem;
		border: 0;
		background: transparent;
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		text-align: center;
		appearance: none;
		cursor: pointer;
	}
	option {
		background: var(--color-surface-raised);
		color: var(--color-text);
	}
	.auto {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 2.75rem;
		border: 0;
		background: transparent;
		color: var(--color-text-secondary);
		font-size: var(--text-xs);
	}
	.track {
		position: relative;
		inline-size: 1.75rem;
		block-size: 1rem;
		border-radius: var(--radius-full);
		background: var(--color-rule-strong);
		transition: background var(--dur-fast) var(--ease-standard);
	}
	.track::after {
		content: '';
		position: absolute;
		inset-block-start: 0.125rem;
		inset-inline-start: 0.125rem;
		inline-size: 0.75rem;
		block-size: 0.75rem;
		border-radius: var(--radius-full);
		background: var(--color-surface);
		transition: translate var(--dur-fast) var(--ease-standard);
	}
	.auto[aria-checked='true'] .track {
		background: var(--color-accent);
	}
	.auto[aria-checked='true'] .track::after {
		translate: 0.75rem 0;
	}
	button:focus-visible,
	select:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
	}
	@container (max-width: 21.5rem) {
		.step {
			display: none;
		}
	}
	/* A message needs the whole first row on a phone. */
	@container (max-width: 47.99rem) {
		.dock:has(.message) .auto {
			display: none;
		}
	}
	@container (min-width: 48rem) {
		.dock {
			grid-template-columns: minmax(0, 1fr) auto auto auto;
			grid-template-areas: 'wave wave wave wave' 'now transport extras end';
			column-gap: var(--space-3);
			padding-inline: var(--space-3);
		}
		.wide {
			display: inline-flex;
		}
	}
</style>
