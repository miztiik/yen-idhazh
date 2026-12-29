// How do the two-run example's URLs move from Run 1 to Run 2? The counts are made up; the rules are the planner's.
(function (root) {
	'use strict';

	const URL_STATES = Object.freeze([
		{ state: 'selected', label: 'Selected, goes to workers' },
		{ state: 'notpicked', label: 'Not selected in this run' },
		{ state: 'failed', label: 'Failed a gate' },
		{ state: 'published', label: 'Already published' },
		{ state: 'eligible', label: 'Passed gates, waiting to rank' },
		{ state: 'offered', label: 'Offered, not screened yet' },
		{ state: 'gone', label: 'No longer in the feeds' }
	]);

	// One square is a tenth of a run's article limit, and `urls` turns squares into a count of URLs.
	const RUN_STEPS = Object.freeze([
		{
			run: 'Run 1',
			label: () => 'Poll feeds',
			title: 'Run 1 polls every eligible feed',
			copy: (urls) => `The planner reads each eligible feed and gets ${urls(100)} URLs. Blue outlines: offered, not screened yet.`
		},
		{
			run: 'Run 1',
			label: () => 'Fetch and screen',
			title: 'Run 1 screens every page',
			copy: (urls) => `${urls(30)} URLs fail a gate (striped amber): failed earlier today, paywalled, too short or too old. ${urls(70)} pass and turn solid blue.`
		},
		{
			run: 'Run 1',
			label: (limit) => `Select ${limit}`,
			title: 'Run 1 picks its batch',
			copy: (urls) => `Green: ${urls(10)} URLs go to workers. Red: ${urls(60)} passed every gate but lost this ranking. Nobody keeps them as a queue.`
		},
		{
			run: 'Run 1',
			label: () => 'Publish and save keys',
			title: 'Only the winners\u2019 keys are saved',
			copy: (urls) => `The published ledger records the ${urls(10)} winning URL keys, so no later run picks them again. Red URLs are logged as losses, but no run reads that log as a work list.`
		},
		{
			run: 'Run 2',
			label: () => 'Poll feeds again',
			title: 'Run 2 polls the feeds again',
			copy: (urls) => `Everything starts unscreened. ${urls(10)} URLs have left the feeds and ${urls(30)} new ones appeared. A red dot marks a URL that lost in Run 1.`
		},
		{
			run: 'Run 2',
			label: () => 'Screen again',
			title: 'Run 2 screens the new snapshot',
			copy: (urls) => `Grey rings are already published. ${urls(30)} fail a gate. ${urls(60)} Run 1 losers are candidates again, beside ${urls(20)} new ones.`
		},
		{
			run: 'Run 2',
			label: (limit) => `Rank and select ${limit}`,
			title: 'Run 2 ranks from scratch',
			copy: (urls) => `${urls(8)} new URLs and ${urls(2)} Run 1 losers win this time (green with a red dot). That is typical soon after a morning run. Later in the day earlier losers can take most of the batch: see the real runs below.`
		}
	]);

	const run1Rank = (position) => (position * 37) % 100;
	const run1Outcome = (position) =>
		run1Rank(position) < 10 ? 'selected' : run1Rank(position) < 40 ? 'failed' : 'notpicked';
	const leftTheFeeds = (position) => run1Rank(position) >= 10 && run1Rank(position) < 20;
	const RUN2_RETURNING_WINNERS = new Set([16, 45]);
	const RUN2_NEW_WINNERS = new Set([0, 4, 9, 13, 18, 22, 25, 28]);

	/** The state of one square at one step; `group` is the first snapshot or the URLs new since Run 1. */
	function squareState(step, group, position) {
		if (group === 'new') {
			if (step < 4) return 'hidden';
			if (step === 4) return 'offered';
			if (position % 3 === 2) return 'failed';
			if (step === 5) return 'eligible';
			return RUN2_NEW_WINNERS.has(position) ? 'selected' : 'notpicked';
		}
		const run1 = run1Outcome(position);
		if (step === 0) return 'offered';
		if (step === 1) return run1 === 'failed' ? 'failed' : 'eligible';
		if (step <= 3) return run1;
		if (leftTheFeeds(position)) return 'gone';
		if (step === 4) return 'offered';
		if (run1 === 'selected') return 'published';
		if (run1 === 'failed') return 'failed';
		if (step === 5) return 'eligible';
		return RUN2_RETURNING_WINNERS.has(position) ? 'selected' : 'notpicked';
	}

	// Three squares of the first grid whose whole journey is spelled out, one caption per step.
	const JOURNEYS = Object.freeze([
		{ letter: 'A', position: 0, captions: ['Offered', 'Passed the gates', 'Picked in Run 1', 'Published, so its key is saved', 'Still in the feed', 'Blocked: already published', 'Cannot come back'] },
		{ letter: 'B', position: 45, captions: ['Offered', 'Passed the gates', 'Lost in Run 1', 'Not saved as a to-do', 'Offered again', 'Passed the gates again', 'Picked in Run 2'] },
		{ letter: 'C', position: 72, captions: ['Offered', 'Passed the gates', 'Lost in Run 1', 'Not saved as a to-do', 'Offered again', 'Passed the gates again', 'Lost again; Run 3 may still pick it'] }
	]);

	root.plannerReplay = Object.freeze({
		SQUARES: Object.freeze({ first: 100, new: 30, saved: 10 }),
		URL_STATES, RUN_STEPS, JOURNEYS, run1Outcome, squareState
	});
})(globalThis);
