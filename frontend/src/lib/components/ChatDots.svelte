<script lang="ts">
	/** What keeps moving beside a waiting line? */
	// Each dot's turn, as the grid lists them: the bottom row first, the right column leading.
	const DOT_ORDER = [7, 6, 5, 4, 3, 2, 1, 0];
</script>

<!-- Decoration: dots that fill and drain for as long as the wait lasts. -->
<span class="dots" aria-hidden="true">
	{#each DOT_ORDER as step, at (step)}
		<span style:--step={step} style:--col={at % 2} style:--row={Math.floor(at / 2)}></span>
	{/each}
</span>

<style>
	.dots {
		display: grid;
		flex: none;
		grid-template-columns: repeat(2, 0.25rem);
		grid-auto-rows: 0.25rem;
		gap: 0.125rem 0.25rem;
		/* A dot drops in at the top edge and leaves at the bottom one. */
		overflow: hidden;
		/* Centred on the capitals rather than on the line box. */
		position: relative;
		inset-block-start: 0.0625rem;
	}
	/* Each dot drops into place, waits, then drops out, a twentieth after the one before: the grid
	   fills, holds all eight, empties and fills again. */
	.dots span {
		/* This dot's place in the mark, so each shows its own patch of one gradient. */
		--x: calc(var(--col) * -0.5rem);
		--y: calc(var(--row) * -0.375rem);
		border-radius: var(--radius-full);
		/* The logo's gradient. With motion reduced it lies still across the whole mark. */
		background: var(--gradient-wordmark) var(--x) var(--y) / 0.75rem 1.375rem no-repeat;
		/* What shows when motion is reduced: every dot in place, evenly lit. */
		opacity: 0.5;
		animation:
			dot-fill var(--dur-shimmer) ease-in-out infinite,
			dot-flow calc(var(--dur-shimmer) * 2) ease-in-out infinite alternate;
		animation-delay: calc((var(--step) - 20) * var(--dur-shimmer) / 20), 0s;
	}
	/* The gradient drifts gently across the mark, as the logo's does in the bar. It is a quarter
	   larger than the mark, so the dots show most of its colours at once. */
	@keyframes dot-flow {
		from {
			background-size: 0.9375rem 1.71875rem;
			background-position: var(--x) var(--y);
		}
		to {
			background-size: 0.9375rem 1.71875rem;
			background-position: calc(var(--x) - 0.1875rem) calc(var(--y) - 0.34375rem);
		}
	}
	@keyframes dot-fill {
		0% {
			opacity: 0.4;
			transform: translateY(-0.75rem);
		}
		10%,
		55% {
			opacity: 1;
			transform: translateY(0);
		}
		65% {
			opacity: 0;
			transform: translateY(0.75rem);
		}
		100% {
			opacity: 0;
			transform: translateY(-0.75rem);
		}
	}
</style>
