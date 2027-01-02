// Which made-up story do the summary pages follow? The docs home follows the same one.
(function (root) {
	'use strict';

	root.summaryStory = Object.freeze({
		outlet: 'Outlet A',
		sourceHeadline: 'Alba dam: villages swamped as disaster strikes',
		article: Object.freeze([
			'A dam above Alba burst on Monday night after three days of heavy rain, flooding three villages.',
			'Officials said 40 homes were flooded: 22 in Benni, 12 in Corra and 6 in Dell.',
			'Rescue teams moved families to higher ground. No deaths have been reported.'
		]),
		headline: 'Alba dam bursts after heavy rain',
		summary: Object.freeze([
			'Heavy rain broke the Alba dam on Monday night and flooded three villages. Rescue teams moved families to higher ground.',
			'Officials count 40 flooded homes, more than half of them in Benni. No deaths have been reported.'
		]),
		chart: Object.freeze({
			title: 'Homes flooded, by village',
			bars: Object.freeze([['Benni', 22], ['Corra', 12], ['Dell', 6]])
		}),
		score: 0.91
	});
})(globalThis);
