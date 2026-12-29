// Which steps does one article path take, and what does each step decide, send on and save?
(function (root) {
	'use strict';

	const PATH_STEPS = Object.freeze({
		'ask-feed': {
			family: 'Feed request',
			title: 'Ask the feed',
			teaser: 'Check that the configured feed is active and eligible, then read its feed document.',
			summary: 'The planning job reads the configured source and saved feed health. An active feed without a supported rest or retirement receives a request and can offer article URLs.',
			decision: 'A future rest deadline or proven retirement stops this feed. A usable feed continues with its article offers.',
			operation: 'The workflow enters the planner, the planner fetches the feed URL, and its local fetch and parse operations turn the response into article offers.',
			evidence: 'feed-health-state records the feed check. discovered-articles records new URL identity and timing.',
			handoffs: [
				{ kind: 'LOCAL API', call: 'POST /api/2026-11-07/plan-feed-ingestion' },
				{ kind: 'SOURCE REQUEST', call: 'GET configured feed URL' },
				{ kind: 'LOCAL API', call: 'POST /api/2026-11-07/fetch-document' },
				{ kind: 'LOCAL API', call: 'POST /api/2026-11-07/parse-document' }
			]
		},
		'read-article': {
			family: 'Possible article',
			title: 'Read one possible article',
			teaser: 'Fetch, sanitize and screen the page before it can enter selection.',
			summary: 'The planner follows one offered URL and extracts readable text. Gates that need no page, such as already published, run before the download; select-articles applies the access, content, word, hidden-text and freshness gates to every parsed article, in a fixed order.',
			decision: 'The first failed gate stops this article. If the page passes, its measured text becomes one admitted candidate.',
			operation: 'A source request gets the page. The planner\'s fetch-document and parse-document operations retain safe article text and measured evidence for screening.',
			evidence: 'A passing article stays in the collection. A failed article gets a reason in rejected-articles and grouped feed-health counters.',
			handoffs: [
				{ kind: 'SOURCE REQUEST', call: 'GET article URL' },
				{ kind: 'LOCAL API', call: 'POST /api/2026-11-07/fetch-document' },
				{ kind: 'LOCAL API', call: 'POST /api/2026-11-07/parse-document' }
			]
		},
		'choose-article': {
			family: 'Selection',
			title: 'Score and choose it',
			teaser: 'Compare the whole admitted pool and choose the strongest current score.',
			summary: 'The selector caches authority, recency, technical delivery and substance once. Before every next winner it recalculates website and feed repeat penalties, then rescans the complete pool.',
			decision: 'The greatest current score wins; an exact tie uses the smaller candidate ID. Diversity changes order, not eligibility.',
			operation: 'The planner calls select-articles. It screens every parsed article, then returns the ordered winners and the loss reason for every unchosen identity.',
			evidence: 'selected-articles keeps the rank, every signed score term and the 0 to 1 score. rejected-articles records duplicate and capacity losses.',
			handoffs: [
				{ kind: 'LOCAL API', call: 'POST /api/2026-11-07/select-articles' }
			]
		},
		'send-worker': {
			family: 'Worker handoff',
			title: 'Send it to a summarizer',
			teaser: 'Partition the selected batch and pass the private article file to one worker.',
			summary: 'Partitioning assigns the existing choices without reranking or changing text. The planner writes selected-articles.json as a private workflow artifact for the worker.',
			decision: 'The article continues only in its assigned worker shard. Partitioning does not reject or backfill an article.',
			operation: 'The planner calls partition-articles, then persist-selected-articles. The private file moves to one digest worker; it is not a committed ledger.',
			evidence: 'selected-articles metadata keeps rank, timing and assignment. selected-articles.json carries the sanitized text only inside the workflow.',
			handoffs: [
				{ kind: 'LOCAL API', call: 'POST /api/2026-11-07/partition-articles' },
				{ kind: 'LOCAL API', call: 'POST /api/2026-11-07/persist-selected-articles' },
				{ kind: 'FILE', call: 'selected-articles.json -> one digest worker' }
			]
		},
		'write-check': {
			family: 'One-item worker',
			title: 'Write and check the summary',
			teaser: 'The model writes the summary; the scorer checks source support.',
			summary: 'A worker sends the sanitized article to the local model-serving API, validates the bounded summary and then asks the faithfulness scorer to compare the summary with source text.',
			decision: 'A valid summary continues. A model failure remains one item failure. The faithfulness result reports evidence but never changes the selected set.',
			operation: 'The worker calls the leased local model-serving API and the separate faithfulness-scorer API. Source text never leaves the controlled job-local destination.',
			evidence: 'The item leaves summary and health payloads. The evaluation row records the scorer identity, both text comparisons and the confidence band.',
			handoffs: [
				{ kind: 'WORKER API', call: 'POST /api/2026-12-23/generate-model-completion' },
				{ kind: 'WORKER API', call: 'POST /api/2026-12-16/score-faithfulness-window' }
			]
		},
		'publish-digest': {
			family: 'Publication',
			title: 'Publish the digest',
			teaser: 'The Publisher assembles this item with the work that completed.',
			summary: 'Assembly collects the worker artifacts, groups related stories, selects leading stories and writes the verified dated digest. Partial worker failure does not erase useful completed items.',
			decision: 'A completed item enters the day. A failed item stays visible in the item-health records rather than silently replacing the run with an empty day.',
			operation: 'The workflow calls the digest Publisher. It owns the story-assembly and lead-selection APIs before validating and landing the day.',
			evidence: 'The day payload reaches frontend/public/digest. The published, item-health, run-shards and day-metrics records describe what landed.',
			handoffs: [
				{ kind: 'PUBLISH API', call: 'POST /api/2026-12-19/publish-digest-day' },
				{ kind: 'PUBLISH API', call: 'POST /api/2026-12-28/assemble-story-day' },
				{ kind: 'PUBLISH API', call: 'POST /api/2026-12-28/select-top-stories' },
				{ kind: 'PUBLISH API', call: 'POST /api/2026-12-28/record-story-clusters' }
			]
		},
		'check-feed-health': {
			family: 'Saved feed health',
			title: 'Check saved feed health',
			teaser: 'Read the endpoint\'s supported rest and recovery evidence before spending a request.',
			summary: 'The planner begins its run and loads bounded saved feed-health-state evidence. A supported future rest deadline tells it that this feed is not eligible for a request now.',
			decision: 'Unknown availability alone does not block an active feed. A supported future rest or proven retirement does.',
			operation: 'The planning operation reads saved records and the source catalog. It does not contact the feed URL when this supported rest still applies.',
			evidence: 'feed-health-state supplies the saved rest deadline, failure streak and the time the calculation was last changed.',
			handoffs: [
				{ kind: 'LOCAL API', call: 'POST /api/2026-11-07/plan-feed-ingestion' }
			]
		},
		'pause-feed': {
			family: 'Feed outcome',
			title: 'Pause this feed',
			teaser: 'Keep the existing rest decision without pretending that a request occurred.',
			summary: 'The planner carries the supported rest calculation into this run\'s feed-health row. It does not manufacture a new check identity or an HTTP result.',
			decision: 'The feed remains paused until its recorded UTC recovery deadline. This is a feed-level decision, not an article rejection.',
			operation: 'The planner records the feed-health outcome through update-feed-health while recording zero performed feed work for this skipped request.',
			evidence: 'feed-health-state keeps the rest deadline and actual run counters. No article row exists because the feed offered nothing in this run.',
			handoffs: [
				{ kind: 'LOCAL API', call: 'POST /api/2026-11-07/update-feed-health' }
			]
		},
		'stop-feed': {
			family: 'End of path',
			title: 'Stop here: no article request',
			teaser: 'This feed contributes no article to the current run.',
			summary: 'There is no feed-page request, article request, selected-articles file, model call or worker work for this feed.',
			decision: 'The path ends before article intake. Other eligible feeds can still continue in the same planner run.',
			operation: 'No further API handoff is made for this feed. The plan run still records its completed status and zero contribution from the resting endpoint.',
			evidence: 'plan-runs retains the execution. feed-health-state retains the supported rest result and the no-check counters.',
			stop: true,
			handoffs: [
				{ kind: 'NO CALL', call: 'No article, worker or model request' }
			]
		},
		'reject-article': {
			family: 'End of article path',
			title: 'Reject this article',
			teaser: 'The first failed screening gate owns the reason and the path stops.',
			summary: 'A screened article can fail a known-history, access, policy, word, concealed-text or freshness rule before numeric selection.',
			decision: 'The article consumes no selected URL slot. The planner can still select other admitted candidates from the same run.',
			operation: 'select-articles screens every parsed article before it ranks any. This one is refused there, or before its download when a gate needs no page.',
			evidence: 'rejected-articles keeps the candidate, stage and reason. feed-health-state keeps the grouped non-failure exclusion count.',
			stop: true,
			handoffs: [
				{ kind: 'LOCAL API', call: 'POST /api/2026-11-07/select-articles' },
				{ kind: 'NO CALL', call: 'Never ranked, so no summarizer gets it' }
			]
		},
		'write-unchecked': {
			family: 'One-item worker',
			title: 'Write the summary; checker unavailable',
			teaser: 'Keep the valid summary and record that no faithfulness score was produced.',
			summary: 'The model-serving API returns a valid summary, but the faithfulness scorer is unavailable or returns no measured score for this item.',
			decision: 'The summary continues to publication as not scored. Missing evidence is named and cannot claim a high score.',
			operation: 'The worker calls the model-serving API. The faithfulness-scorer request fails or produces no score, so the worker logs that and writes no evaluation row.',
			evidence: 'The item keeps its summary. No evaluation row is written, and no faithfulness number is invented.',
			handoffs: [
				{ kind: 'WORKER API', call: 'POST /api/2026-12-23/generate-model-completion' },
				{ kind: 'WORKER API', call: 'POST /api/2026-12-16/score-faithfulness-window -> unavailable' }
			]
		},
		'publish-not-scored': {
			family: 'Publication with missing evidence',
			title: 'Publish, not scored',
			teaser: 'The summary reaches the digest with an explicit missing-evaluation reason.',
			summary: 'Assembly keeps the completed text. Finding no evaluation for the item, it publishes it as medium with the reason not_scored, never as high or low.',
			decision: 'The item can publish. The operator sees medium / not_scored; the raw score remains absent.',
			operation: 'The digest Publisher receives the worker artifact and validates the saved item state before landing the day.',
			evidence: 'The day payload keeps the summary with band medium and reason not_scored. item-health records the item as ok at the summarize stage.',
			stop: true,
			handoffs: [
				{ kind: 'PUBLISH API', call: 'POST /api/2026-12-19/publish-digest-day' }
			]
		}
	});

	const SCENARIOS = Object.freeze({
		healthy: {
			label: 'Article published',
			summary: 'One readable article is selected, summarized, checked and published.',
			steps: ['ask-feed', 'read-article', 'choose-article', 'send-worker', 'write-check', 'publish-digest'],
			secondary: [
				{ kind: 'WORKER API', call: 'POST /api/2026-11-08/run-ner-spacy' },
				{ kind: 'WORKER API', call: 'POST /api/2026-12-17/encode-search-texts' }
			]
		},
		'feed-rest': {
			label: 'Feed resting',
			summary: 'Saved health says this feed is resting, so no article request or worker work starts for this feed.',
			steps: ['check-feed-health', 'pause-feed', 'stop-feed']
		},
		'article-rejected': {
			label: 'Article rejected',
			summary: 'The feed answers, but one possible article fails a screening gate before selection.',
			steps: ['ask-feed', 'read-article', 'reject-article']
		},
		'eval-missing': {
			label: 'Published, not scored',
			summary: 'The article is summarized, but the checker is unavailable; the item still publishes with explicit missing evidence.',
			steps: ['ask-feed', 'read-article', 'choose-article', 'send-worker', 'write-unchecked', 'publish-not-scored'],
			secondary: [
				{ kind: 'WORKER API', call: 'POST /api/2026-11-08/run-ner-spacy' },
				{ kind: 'WORKER API', call: 'POST /api/2026-12-17/encode-search-texts' }
			]
		}
	});

	root.plannerPaths = Object.freeze({ PATH_STEPS, SCENARIOS });
})(globalThis);
