// Which made-up examples do the topic pages show? A test runs each through the topic run's own code.
(function (root) {
	'use strict';

	const report = (story_id, outlet, date, title, summary) => ({ story_id, date, source_name: outlet, title, summary });

	// Three reports of one made-up event, the central one first.
	const DAM_REPORTS = [
		report('dam-1', 'Outlet A', '2026-11-02', 'Alba dam bursts after heavy rain',
			'A dam above Alba burst on Monday after three days of heavy rain, flooding 40 homes.'),
		report('dam-2', 'Outlet B', '2026-11-03', 'Rescue teams reach cut-off villages near Alba',
			'Rescue teams reached two villages cut off by the flood. No deaths have been reported.'),
		report('dam-3', 'Outlet C', '2026-11-04', 'Inquiry ordered into Alba dam failure',
			'The state government ordered an inquiry into why the dam failed and promised a report within a month.')
	];

	const digest = (key, label, summary, outcome) => ({
		key, label, outcome,
		reply: {
			headline: 'Alba dam bursts after days of heavy rain', summary, who: ['State government'], where: 'Alba',
			when: 'Monday', why_how: '', updates: [], conflicts: []
		}
	});

	root.topicExamples = Object.freeze({
		// The four levels of the tree, one topic deep.
		tree: {
			topic: 'Monsoon Floods',
			events: [
				{
					event: 'Dam bursts near Alba',
					clusters: [
						{ cluster: 'The burst', stories: [['Outlet A', 'Alba dam bursts after heavy rain'], ['Outlet B', 'Floods follow dam collapse near Alba'], ['Outlet D', 'Villages flooded as Alba dam gives way']] },
						{ cluster: 'The inquiry', stories: [['Outlet C', 'Inquiry ordered into Alba dam failure'], ['Outlet A', 'Alba dam inquiry to report in a month']] }
					]
				},
				{
					event: 'Southern rivers cross danger mark',
					clusters: [{ cluster: 'The rivers', stories: [['Outlet B', 'Southern rivers cross danger mark'], ['Outlet D', 'Towns on alert as southern rivers rise']] }]
				}
			]
		},
		// How a new story cluster compares with an event: founder similarity, then each newest report.
		joins: [
			{ label: 'A follow-up next day', founder: 0.86, members: [[0.93, 1], [0.91, 2], [0.88, 2]] },
			{ label: 'A late development', founder: 0.77, members: [[0.92, 1], [0.9, 0], [0.86, 2], [0.8, 1], [0.91, 1]] },
			{ label: 'A chain that drifted', founder: 0.71, members: [[0.94, 2], [0.92, 1], [0.91, 1]] },
			{ label: 'A look-alike elsewhere', founder: 0.81, members: [[0.88, 0], [0.86, 1], [0.91, 0]] }
		],
		// Pairs of headlines on two days: are they two editions of one series, never one event?
		editions: [
			{ label: 'Briefing', a: 'Morning Briefing: Nov. 13', b: 'Morning Briefing: Nov. 14, 2026', editions: true, why: 'The same words, apart from the date.' },
			{ label: 'Gold prices', a: 'Gold prices fall in Indian cities', b: 'Gold prices rise across Indian metros', editions: true, why: 'A shared opening that names a series: two days of one column.' },
			{ label: 'Water level', a: 'Mettur Dam water level recorded at 92.01 feet on Wednesday', b: 'Mettur Dam water level stands at 92.14 feet', editions: true, why: 'A new reading of a named series.' },
			{ label: 'Protest toll', a: 'Fuel price protest leaves 2 dead', b: 'Fuel price protest leaves 5 dead', editions: false, why: 'Casualty words: a rising toll is one developing story.' },
			{ label: 'Wildfire', a: 'Wildfire burns 1,000 acres near Rio Alto', b: 'Wildfire burns 5,000 acres near Rio Alto', editions: false, why: 'No series name, so new figures mean a developing story.' },
			{ label: 'Two publishers', a: 'Gold prices fall in Indian cities', b: 'Gold prices rise across Indian metros', otherOutlet: true, editions: false, why: 'Only one publisher\u2019s own template is compared.' }
		],
		// Reports a day over five weeks, day 1 first.
		timelines: [
			{ label: 'A one-day story', days: [3] },
			{ label: 'A week of news', days: [3, 2, 2, 0, 1, 0, 1] },
			{ label: 'A slow drip', days: [1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1] },
			{ label: 'It comes back', days: [2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2] }
		],
		// Reports a day over fifteen days, today last, and whether the last count found the topic hot.
		hot: [
			{ label: 'A sudden surge', wasHot: false, days: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 6, 7] },
			{ label: 'Busy, as usual', wasHot: false, days: [6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6] },
			{ label: 'Still warm, was hot', wasHot: true, days: [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 5, 6] },
			{ label: 'Too few publishers', wasHot: false, days: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 4] },
			{ label: 'One very big day', wasHot: false, days: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 9] }
		],
		// A topic's four story clusters, the names other topics hold, and names to try.
		naming: {
			clusters: [
				['Monsoon floods cut off villages in the valley'],
				['Rescue teams reach flooded valley villages'],
				['Monsoon rain floods city streets overnight'],
				['Floods damage crops as monsoon rain continues']
			],
			taken: ['Valley Floods', 'Heatwave'],
			presets: ['Monsoon Floods', 'Monsoon Rain Damage', 'Monsoon Floods Hit The Valley', 'Floods in the Valley', 'Floods: Live!']
		},
		writing: {
			reports: DAM_REPORTS,
			digests: [
				digest('faithful', 'A faithful summary', 'A dam above Alba burst after three days of heavy rain and flooded 40 homes. Rescue teams have reached two cut-off villages, and the government has ordered an inquiry.', { fallback: false, reason: null }),
				digest('number', 'A number no report states', 'A dam above Alba burst after three days of heavy rain and flooded 400 homes. The government has ordered an inquiry.', { fallback: true, reason: 'unsupported_number' }),
				digest('doubted', 'A claim the reports do not support', 'The dam above Alba burst because engineers ignored safety warnings.', { fallback: true, reason: 'unfaithful_summary' })
			],
			explanations: [
				{ key: 'own', label: 'In its own words', reply: { why: 'Days of heavy rain overwhelmed the dam', how: 'The wall gave way and water swept into homes below' }, outcome: { why: 'kept', how: 'kept' } },
				{ key: 'copied', label: 'A sentence copied', reply: { why: 'unknown', how: 'A dam above Alba burst on Monday after three days of heavy rain' }, outcome: { why: 'unknown', how: 'copied_text_dropped' } },
				{ key: 'number', label: 'A made-up figure', reply: { why: 'Rain of 300 mm overwhelmed the dam', how: 'unknown' }, outcome: { why: 'unsupported_number_dropped', how: 'unknown' } },
				{ key: 'doubted', label: 'An unsupported cause', reply: { why: 'Engineers had ignored safety warnings', how: 'unknown' }, outcome: { why: 'unsupported_detail_dropped', how: 'unknown' } }
			],
			// The faithfulness reading a made-up scorer gives any sentence holding these words; every other reads high.
			doubts: { words: 'ignored', score: 0.12, otherwise: 0.93 }
		},
		// Each map check: its name, what a miss suggests, whether it reads as a share, and a value to start from.
		mapChecks: {
			outlier_share: { name: 'Stories in no topic', miss: 'Topics too loose, or too strict.', share: true, start: 0.22 },
			silhouette: { name: 'Silhouette', miss: 'Topics blur into each other.', share: false, start: 0.55 },
			dbcv: { name: 'Density validity', miss: 'Poor separation between dense groups.', share: false, start: 0.36 },
			coherence_cv: { name: 'Keyword coherence', miss: 'Keywords that do not occur together.', share: false, start: 0.45 },
			keyword_diversity: { name: 'Keyword variety', miss: 'Topics recycle the same words.', share: true, start: 0.9 },
			largest_topic_share: { name: 'Largest topic', miss: 'One catch-all topic.', share: true, start: 0.05 },
			label_faithfulness: { name: 'Name faithfulness', miss: 'Names drifting from their stories.', share: false, start: 0.9 },
			label_parse_rate: { name: 'Replies parsed', miss: 'The prompt or the model is unstable.', share: true, start: 1 },
			digest_pass_rate: { name: 'Summaries passed', miss: 'Summaries failing the fact checks.', share: true, start: 0.95 },
			new_unassigned_share: { name: 'New stories in no topic', miss: 'News the saved topics do not cover, so the next run fits.', share: true, start: 0.08 }
		},
		// What the join scorer weighs, under the names the run gives each measure.
		joinMeasures: {
			founder_similarity: 'Likeness to the first report', similarity: 'Likeness to the event\u2019s centre',
			member_similarity: 'Likeness to its reports, on average', term_similarity: 'Shared words and names',
			shared_entity_weight: 'Shared names, rarer ones counting more', place_match: 'Same countries',
			time_overlap: 'Same stated dates', publication_gap_hours: 'Hours since its newest report',
			silence_ratio: 'That silence against its fading time', margin: 'Lead over the next best event'
		},
		// What the judge is asked, one made-up question each. `task` is the judge's own name for it.
		judgeTasks: [
			{ task: 'same_occurrence', label: 'Same occurrence?', ask: 'Do two reports tell the same occurrence?', shown: ['Report: Alba dam bursts after heavy rain', 'Report: Floods follow dam collapse near Alba'], answers: ['Yes', 'No', 'Unclear'] },
			{ task: 'event_join', label: 'Joins the event?', ask: 'Does a new report belong to the event its first report started?', shown: ['First report: Alba dam bursts after heavy rain', 'New report: Inquiry ordered into Alba dam failure'], answers: ['Yes', 'No', 'Unclear'] },
			{ task: 'block_grouping', label: 'Group these', ask: 'How do up to six related reports group into events and occurrences?', shown: ['1. Alba dam bursts', '2. Floods follow dam collapse', '3. Dam inquiry ordered', '4. Rivers rise in the south'], answers: ['Groups of report numbers'] },
			{ task: 'odd_story', label: 'Odd report out', ask: 'Which of six reports does not belong to the event?', shown: ['Five reports of the dam burst', 'One report about a road closure nearby'], answers: ['A number from 1 to 6'] },
			{ task: 'odd_event', label: 'Odd headline out', ask: 'Which of six headlines is about a different subject?', shown: ['Five events from one topic', 'One event from its nearest topic'], answers: ['A number from 1 to 6'] },
			{ task: 'duplicate_topic', label: 'Same subject?', ask: 'Are two groups of headlines one subject?', shown: ['A topic\u2019s headlines: floods, rescues, dams', 'Its nearest topic\u2019s headlines: rivers, rainfall'], answers: ['Yes', 'No', 'Unclear'] },
			{ task: 'name_coverage', label: 'Does the name fit?', ask: 'Is this headline about the subject the topic\u2019s name says?', shown: ['Topic name: Monsoon Floods', 'A headline the namer never read'], answers: ['Yes', 'No', 'Unclear'] },
			{ task: 'relation', label: 'Linked happenings?', ask: 'Are two linked reports developments of one happening?', shown: ['Report: Alba dam bursts', 'Report: Southern towns on alert as rivers rise'], answers: ['Yes', 'No', 'Unclear'] },
			{ task: 'pill_check', label: 'Is the pill right?', ask: 'Is a story that wears the Hot topic pill about what it names?', shown: ['Hot name: Monsoon Floods', 'Other reports of the topic', 'The story wearing the pill'], answers: ['Yes', 'No', 'Unclear'] },
			{ task: 'fact_check', label: 'Is this stated?', ask: 'Do an event\u2019s reports support one of its answers?', shown: ['Answer: Where: Alba', 'The reports that state it, then others'], answers: ['Yes', 'No', 'Unclear'] }
		]
	});
})(globalThis);
