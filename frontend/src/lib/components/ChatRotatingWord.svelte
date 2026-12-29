<script lang="ts">
	/** Which of a running step's names shows now? The first at once, then each in turn. */
	let { words, seconds }: { words: string[]; seconds: number } = $props();

	let at = $state(0);
	$effect(() => {
		// A reader who asks for less motion keeps the first name.
		if (words.length < 2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		const timer = setInterval(() => (at += 1), seconds * 1000);
		return () => clearInterval(timer);
	});
</script>

{words[at % words.length]}
