// What did real planner runs record? Numbers copied from their ledgers, each labelled with its UTC day.
(function (root) {
	'use strict';

	// How many of each run's picks had already lost an earlier run, and the two medians. A run picked
	// at most `limit` articles, and `lookback_hours` is how far back an earlier loss was looked for.
	const RETURNING_PICKS = {
		day: '2026-12-27',
		limit: 100,
		lookback_hours: 36,
		runs: [
			{ start: '08:50', fresh: 100, returning: 0 },
			{ start: '13:37', fresh: 76, returning: 24 },
			{ start: '15:25', fresh: 49, returning: 51 },
			{ start: '18:05', fresh: 54, returning: 46 },
			{ start: '18:55', fresh: 27, returning: 73 },
			{ start: '20:48', fresh: 43, returning: 57 },
			{ start: '22:17', fresh: 38, returning: 62 },
			{ start: '23:59', fresh: 37, returning: 63 }
		],
		median_words: { fresh: 834.5, returning: 458.5 }
	};

	// One run, saved before scores moved to a 0 to 1 scale, so its scores are points. `run_settings`
	// are the values its own rows show.
	const SNAPSHOT = {
		run_settings: {
			article_limit: 8,
			source_authority_weight: 1,
			recency_weight: 0.6,
			recency_half_life_hours: 18,
			lambda_domain: 0.04,
			lambda_feed: 0.02,
			novelty_bonus: 0.15
		},
		snapshot: {
			captured_day: '2026-12-23',
			run_id: '2026-12-23-51307427871',
			started_at: '2026-12-23T10:17:46.126Z',
			selection_started_at: '2026-12-23T10:40:01Z',
			evaluated_at: '2026-12-23T10:17:46Z',
			status: 'completed',
			selected_count: 8,
			selected_website_groups: 7,
			selected_feeds: 8,
			mean_substance_score: 1.3,
			duration_ms: 1352849,
			select_duration_ms: 19069,
			dispatch_count: 2,
			rejected_count: 1646,
			feed_rows: 199,
			provenance: [
				'state/raw/feed-ingest-plan/plan-runs/2026/12/23',
				'state/raw/feed-ingest-plan/selected-articles/2026/12/23',
				'state/raw/feed-ingest-plan/rejected-articles/2026/12/23',
				'state/raw/feed-ingest-plan/feed-health-state/2026/12/23'
			],
			producer: 'services/feed-ingest-plan'
		},
		selected: [
			{ rank: 1, feed_id: 'guardian-world', title: 'Labour defends police cuts plan, amid reports number of forces will be halved \u2013 UK politics live', host: 'www.theguardian.com', worker: 1, source_weight: 1, age_hours: 0.2356, timing_basis: 'published_at', word_count: 1221, substance_word_count: 1009, authority: 1, recency: 0.594582, article_pass_adjustment: 0, substance: 1.3, base_score: 2.894582, domain_penalty: 0, feed_penalty: 0, novelty: 0.15, marginal_score: 3.044582, prior_website_winners: 0, prior_feed_winners: 0 },
			{ rank: 2, feed_id: 'inside-climate-news', title: 'The Year in Climate: The Planet Kept Warming. The UN Stalled. Voters Revolted.', host: 'insideclimatenews.org', worker: 0, source_weight: 1, age_hours: 0.2961, timing_basis: 'published_at', word_count: 2621, substance_word_count: 2408, authority: 1, recency: 0.593197, article_pass_adjustment: 0, substance: 1.3, base_score: 2.893197, domain_penalty: 0, feed_penalty: 0, novelty: 0.15, marginal_score: 3.043197, prior_website_winners: 0, prior_feed_winners: 0 },
			{ rank: 3, feed_id: 'elpais-en', title: 'Clint Eastwood, Hollywood hero and tough guy, dies at 96', host: 'english.elpais.com', worker: 0, source_weight: 0.95, age_hours: 0.7625, timing_basis: 'published_at', word_count: 970, substance_word_count: 921, authority: 0.95, recency: 0.582639, article_pass_adjustment: -0.001202, substance: 1.3, base_score: 2.831437, domain_penalty: 0, feed_penalty: 0, novelty: 0.15, marginal_score: 2.981437, prior_website_winners: 0, prior_feed_winners: 0 },
			{ rank: 4, feed_id: 'guardian-business', title: '\u2018A unique, safe place\u2019: community mourns loss of rail ticket office in digital era', host: 'www.theguardian.com', worker: 0, source_weight: 1, age_hours: 1.2883, timing_basis: 'published_at', word_count: 1328, substance_word_count: 1230, authority: 1, recency: 0.57096, article_pass_adjustment: 0, substance: 1.3, base_score: 2.87096, domain_penalty: -0.04, feed_penalty: 0, novelty: 0.15, marginal_score: 2.98096, prior_website_winners: 1, prior_feed_winners: 0 },
			{ rank: 5, feed_id: 'canary-media', title: 'What to read, watch, and play this holiday if you\u2019re into clean energy', host: 'www.canarymedia.com', worker: 0, source_weight: 0.95, age_hours: 1.7961, timing_basis: 'published_at', word_count: 1623, substance_word_count: 1516, authority: 0.95, recency: 0.559904, article_pass_adjustment: 0, substance: 1.3, base_score: 2.809904, domain_penalty: 0, feed_penalty: 0, novelty: 0.15, marginal_score: 2.959904, prior_website_winners: 0, prior_feed_winners: 0 },
			{ rank: 6, feed_id: 'economic-times', title: 'Bahrain welcomes investments from India', host: 'economictimes.indiatimes.com', worker: 1, source_weight: 0.95, age_hours: 0.6981, timing_basis: 'published_at', word_count: 914, substance_word_count: 873, authority: 0.95, recency: 0.584086, article_pass_adjustment: -0.032131, substance: 1.3, base_score: 2.801955, domain_penalty: 0, feed_penalty: 0, novelty: 0.15, marginal_score: 2.951955, prior_website_winners: 0, prior_feed_winners: 0 },
			{ rank: 7, feed_id: 'kr-asia', title: 'China\u2019s AI talent race shifts to engineers who can cut computing costs', host: 'kr-asia.com', worker: 1, source_weight: 0.9, age_hours: 0.2875, timing_basis: 'published_at', word_count: 2470, substance_word_count: 2367, authority: 0.9, recency: 0.593394, article_pass_adjustment: 0, substance: 1.3, base_score: 2.793394, domain_penalty: 0, feed_penalty: 0, novelty: 0.15, marginal_score: 2.943394, prior_website_winners: 0, prior_feed_winners: 0 },
			{ rank: 8, feed_id: 'grist', title: 'California Governor Gavin Newsom\u2019s complicated climate legacy', host: 'grist.org', worker: 1, source_weight: 0.9, age_hours: 0.5461, timing_basis: 'published_at', word_count: 2048, substance_word_count: 1829, authority: 0.9, recency: 0.587514, article_pass_adjustment: 0, substance: 1.3, base_score: 2.787514, domain_penalty: 0, feed_penalty: 0, novelty: 0.15, marginal_score: 2.937514, prior_website_winners: 0, prior_feed_winners: 0 }
		],
		score_term_averages: { authority: 0.95625, recency: 0.583284, article_pass_adjustment: -0.004167, substance: 1.3, domain_penalty: -0.005, feed_penalty: 0, novelty: 0.15 },
		rejection_reasons: [
			{ reason: 'REJECTED_GLOBAL_CAPACITY_REACHED', count: 1042 },
			{ reason: 'PAYWALL_OR_BLOCKED', count: 200 },
			{ reason: 'FETCH_FAILED_HTTP', count: 195 },
			{ reason: 'REJECTED_SCREENING_MIN_WORDS', count: 143 },
			{ reason: 'REJECTED_SCREENING_AGE_CEILING', count: 52 },
			{ reason: 'EXTRACT_EMPTY', count: 6 },
			{ reason: 'CONCEALED_TEXT', count: 3 },
			{ reason: 'CATEGORY_EXCLUDED', count: 2 },
			{ reason: 'EXTRACT_FAILED', count: 2 },
			{ reason: 'LINK_HEAVY', count: 1 }
		],
		rejection_stages: [
			{ stage: 'curate-article-portfolio', count: 1042 },
			{ stage: 'screen-article-candidates', count: 401 },
			{ stage: 'harvest-feeds', count: 203 }
		],
		feed_totals: { feed_reads: 191, productive_reads: 189, failed_reads: 2, feed_requests: 239, article_requests: 2086, offered_items: 8814, article_candidates: 1107, articles_selected: 8 },
		availability_counts: [
			{ availability: 'eligible', count: 191 },
			{ availability: 'resting', count: 7 },
			{ availability: 'retired', count: 1 }
		],
		top_opportunity_feeds: [
			{ feed_id: 'deccan-chronicle', availability: 'eligible', items: 607, article_candidates: 308, articles_selected: 0, feed_requests: 2, article_requests: 352 },
			{ feed_id: 'free-press-journal', availability: 'eligible', items: 133, article_candidates: 124, articles_selected: 0, feed_requests: 1, article_requests: 128 },
			{ feed_id: 'hindustan-times', availability: 'eligible', items: 100, article_candidates: 79, articles_selected: 0, feed_requests: 1, article_requests: 81 },
			{ feed_id: 'business-today-in', availability: 'eligible', items: 94, article_candidates: 69, articles_selected: 0, feed_requests: 2, article_requests: 88 },
			{ feed_id: 'ecns', availability: 'eligible', items: 100, article_candidates: 60, articles_selected: 0, feed_requests: 1, article_requests: 65 },
			{ feed_id: 'independent-world', availability: 'eligible', items: 70, article_candidates: 39, articles_selected: 0, feed_requests: 1, article_requests: 44 },
			{ feed_id: 'the-federal', availability: 'eligible', items: 103, article_candidates: 38, articles_selected: 0, feed_requests: 1, article_requests: 44 },
			{ feed_id: 'economic-times', availability: 'eligible', items: 51, article_candidates: 37, articles_selected: 1, feed_requests: 1, article_requests: 37 },
			{ feed_id: 'euronews', availability: 'eligible', items: 50, article_candidates: 31, articles_selected: 0, feed_requests: 1, article_requests: 32 },
			{ feed_id: 'thehindu-business', availability: 'eligible', items: 60, article_candidates: 25, articles_selected: 0, feed_requests: 1, article_requests: 51 },
			{ feed_id: 'japan-times', availability: 'eligible', items: 30, article_candidates: 25, articles_selected: 0, feed_requests: 1, article_requests: 26 },
			{ feed_id: 'guardian-world', availability: 'eligible', items: 45, article_candidates: 22, articles_selected: 1, feed_requests: 1, article_requests: 23 }
		],
		selected_feed_opportunity: [
			{ feed_id: 'guardian-world', availability: 'eligible', items: 45, article_candidates: 22, articles_selected: 1, feed_requests: 1, article_requests: 23, rank: 1, marginal_score: 3.044582 },
			{ feed_id: 'inside-climate-news', availability: 'eligible', items: 10, article_candidates: 3, articles_selected: 1, feed_requests: 1, article_requests: 3, rank: 2, marginal_score: 3.043197 },
			{ feed_id: 'elpais-en', availability: 'eligible', items: 59, article_candidates: 1, articles_selected: 1, feed_requests: 1, article_requests: 1, rank: 3, marginal_score: 2.981437 },
			{ feed_id: 'guardian-business', availability: 'eligible', items: 40, article_candidates: 14, articles_selected: 1, feed_requests: 1, article_requests: 15, rank: 4, marginal_score: 2.98096 },
			{ feed_id: 'canary-media', availability: 'eligible', items: 100, article_candidates: 2, articles_selected: 1, feed_requests: 2, article_requests: 2, rank: 5, marginal_score: 2.959904 },
			{ feed_id: 'economic-times', availability: 'eligible', items: 51, article_candidates: 37, articles_selected: 1, feed_requests: 1, article_requests: 37, rank: 6, marginal_score: 2.951955 },
			{ feed_id: 'kr-asia', availability: 'eligible', items: 10, article_candidates: 2, articles_selected: 1, feed_requests: 1, article_requests: 2, rank: 7, marginal_score: 2.943394 },
			{ feed_id: 'grist', availability: 'eligible', items: 20, article_candidates: 4, articles_selected: 1, feed_requests: 1, article_requests: 4, rank: 8, marginal_score: 2.937514 }
		],
		rejection_feeds: [
			{ feed_id: 'deccan-chronicle', count: 352 },
			{ feed_id: 'free-press-journal', count: 128 },
			{ feed_id: 'business-today-in', count: 83 },
			{ feed_id: 'hindustan-times', count: 81 },
			{ feed_id: 'ecns', count: 65 },
			{ feed_id: 'the-hindu-national', count: 60 },
			{ feed_id: 'thehindu-business', count: 51 },
			{ feed_id: 'the-federal', count: 43 },
			{ feed_id: 'toi-top', count: 42 },
			{ feed_id: 'thehindu-intl', count: 41 },
			{ feed_id: 'independent-world', count: 39 },
			{ feed_id: 'nature', count: 37 }
		]
	};

	root.plannerRuns = Object.freeze({ RETURNING_PICKS, SNAPSHOT });
})(globalThis);
