// Which numbers and model names do the topic pages state? A test holds each to the topic run's code and config.
(function (root) {
	'use strict';

	root.topicSettings = Object.freeze({
		windowDays: 14,
		models: { encoder: 'EmbeddingGemma-2', writer: 'Ornith 1.5 9B', judge: 'Gemma 4 12B' },
		encoder: { dimensions: 768, tokens: 8192 },
		join: {
			founderFloor: 0.75, recentReports: 5, linkSimilarity: 0.9, anchoredSimilarity: 0.85, anchoredShared: 2,
			candidates: 15
		},
		series: { headlineOverlap: 0.4 },
		links: { floor: 0.7, fanout: 3 },
		fade: {
			tauMultiple: 3, tauPriorGaps: 3, tauMin: 1, tauMax: 30, activeEnter: 1.5, activeExit: 0.5,
			dormantBelow: 0.05, dormantAfterDays: 15, dormantAfterTaus: 3, signatureReports: 2, signatureMonths: 24,
			anchorMonths: 12
		},
		topics: {
			dimensions: 5, minClusterSize: 15, ngramMax: 3, keywordCandidates: 40, keywords: 10, assignPercentile: 5,
			assignFloor: 0.5
		},
		cadence: { fitEveryDays: 7, driftClusters: 50, driftShare: 0.4, keepNameShare: 0.8 },
		revise: {
			agreeingRuns: 2, mergeGapDays: 10, heaviestNames: 10, sharedNames: 5, intruderReadings: 4,
			intruderFloor: 0.5
		},
		names: { words: 4, wordSupport: 2, heldOut: 0.25, maxTopics: 120 },
		writing: {
			digestEvents: 25, digestReports: 6, explainEvents: 25, explainReports: 6, supportFloor: 0.5,
			copiedWords: 12, briefingEvents: 8, briefingSentences: '3 to 5', reportTabs: 5
		},
		hot: {
			activityRatio: 1.5, exitRatio: 1.2, baselineDays: 14, minPublishers: 5, publisherHours: 48,
			eventPublishers: 8, eventHours: 24, maxTopics: 3, maxDayShare: 0.1, pillDays: 3, staleHours: 12,
			cleanDays: 14, judgedStories: 30, judgedShare: 0.9
		},
		// Each map check's target, keyed by the name the run files it under.
		quality: {
			outlier_share: { min: 0.15, max: 0.3 }, silhouette: { min: 0.35 }, dbcv: { min: 0.25 },
			coherence_cv: { min: 0.55 }, keyword_diversity: { min: 0.75 }, largest_topic_share: { max: 0.15 },
			label_faithfulness: { min: 0.65 }, label_parse_rate: { min: 0.98 }, digest_pass_rate: { min: 0.9 },
			new_unassigned_share: { max: 0.4 }
		},
		judge: {
			liveQuestions: 188, frozenQuestions: 35, nightlyLimit: 215, plantedCases: 20, verdictLagDays: 2,
			auditCases: 10, resamples: 1000, confidence: 0.95
		},
		trials: { joinStep: 0.02, missedRise: 0.05, tuneCases: 30, differentCases: 10, expiryDays: 14, windowDays: 4 },
		scorer: { measures: 10, fitCases: 200, holdoutJoins: 400, precisionFloor: 0.9, auditJoins: 30 }
	});
})(globalThis);
