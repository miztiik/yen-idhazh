// How does the planner gate, score and order articles, and with which settings? The planner pages run
// this, and services/feed-ingest-plan/test/explain-digest-plan.test.ts holds it to the planner's code.
(function (root) {
	'use strict';

	// config/feed-ingest-plan.json, and the collect and evaluation settings of config/idhazh.json.
	const SETTINGS = Object.freeze({
		articleLimit: 100,
		minSelectionScore: 0.3,
		ageCeilingHours: 36,
		minWords: 180,
		authorityWeight: 1,
		recencyWeight: 0.6,
		recencyHalfLifeHours: 18,
		passPenaltyEnabled: true,
		reliabilityFloor: 0.5,
		reliabilityWindowDays: 30,
		lambdaDomain: 0.04,
		lambdaFeed: 0.02,
		noveltyBonus: 0.15,
		substanceRampEnd: 750,
		substanceSweetMax: 3500,
		substancePlateauStart: 6000,
		substanceFull: 1,
		substanceFloor: 0.8,
		densityWeight: 0.3,
		densityFull: 1,
		headlineCap: 0.25,
		shoutingWeight: 0.1,
		punctuationWeight: 0.1,
		mismatchWeight: 0.05,
		bandHigh: 0.8,
		bandMedium: 0.5,
		restChecks: 5,
		restHours: 24,
		retirementChecks: 7,
		retirementAgeHours: 36
	});

	/** The same settings read from the two config files, so a reader can load other ones into a page. */
	function readSettings(planner, digest) {
		const curate = planner.curate_articles;
		const substance = curate.substance;
		const availability = planner.availability;
		const settings = {
			articleLimit: curate.article_limit,
			minSelectionScore: curate.min_selection_score,
			ageCeilingHours: curate.global_age_ceiling_hours,
			minWords: planner.triage.min_words,
			authorityWeight: curate.source_authority_weight,
			recencyWeight: planner.triage.recency_weight,
			recencyHalfLifeHours: planner.triage.recency_half_life_hours,
			passPenaltyEnabled: curate.source_reliability_penalty_enabled,
			reliabilityFloor: digest.collect.reliability_floor,
			reliabilityWindowDays: digest.collect.reliability_window_days,
			lambdaDomain: curate.diversity.lambda_domain,
			lambdaFeed: curate.diversity.lambda_feed,
			noveltyBonus: curate.diversity.novelty_bonus,
			substanceRampEnd: substance.word_count_ramp_end,
			substanceSweetMax: substance.word_count_sweet_spot_max,
			substancePlateauStart: substance.word_count_plateau_start,
			substanceFull: substance.length_scores.full,
			substanceFloor: substance.long_form_floor_score,
			densityWeight: substance.entity_density_weight,
			densityFull: substance.entity_density_full_credit,
			headlineCap: substance.headline_hype_penalty,
			shoutingWeight: substance.headline.shouting_weight,
			punctuationWeight: substance.headline.punctuation_weight,
			mismatchWeight: substance.headline.opening_mismatch_weight,
			bandHigh: digest.evaluation.band_high_min,
			bandMedium: digest.evaluation.band_medium_min,
			restChecks: availability.consecutive_failed_checks_before_rest,
			restHours: availability.rest_hours,
			retirementChecks: availability.failed_recovery_checks_before_retirement,
			retirementAgeHours: availability.retirement_minimum_age_hours
		};
		const missing = Object.keys(settings).filter((name) =>
			name === 'passPenaltyEnabled' ? typeof settings[name] !== 'boolean' : !Number.isFinite(settings[name]));
		if (missing.length) throw new Error('These settings are missing: ' + missing.join(', '));
		return settings;
	}

	/** Saved scores keep four decimals. */
	function roundScore(value) {
		const rounded = Math.round(value * 10000) / 10000;
		return rounded === 0 ? 0 : rounded;
	}

	function substanceScore({ words, density, shouting, punctuation, mismatch }, settings) {
		const full = settings.substanceFull;
		const length = words < settings.substanceRampEnd ? full * (words / settings.substanceRampEnd)
			: words <= settings.substanceSweetMax ? full
			: words <= settings.substancePlateauStart
				? full + (settings.substanceFloor - full) * (words - settings.substanceSweetMax)
					/ (settings.substancePlateauStart - settings.substanceSweetMax)
				: settings.substanceFloor;
		const detail = settings.densityWeight * Math.min(1, Math.max(0, density / settings.densityFull));
		const headline = Math.min(settings.headlineCap, settings.shoutingWeight * Number(Boolean(shouting))
			+ settings.punctuationWeight * Number(Boolean(punctuation)) + settings.mismatchWeight * Number(Boolean(mismatch)));
		return { length, detail, headline, total: length + detail - headline };
	}

	/** `age` is in hours and `pass` a fraction; either is null when the planner has not measured it. */
	function baseScore(article, settings) {
		const authority = settings.authorityWeight * article.weight;
		const recency = article.age === null ? 0
			: settings.recencyWeight * 0.5 ** (Math.max(0, article.age) / settings.recencyHalfLifeHours);
		const delivery = !settings.passPenaltyEnabled || article.pass === null ? 0
			: -authority * (1 - Math.max(settings.reliabilityFloor, article.pass));
		const substance = substanceScore(article, settings);
		return { authority, recency, delivery, substance, base: ((authority + recency) + delivery) + substance.total };
	}

	function repeatTerms(websiteWins, feedWins, settings, diversity = true) {
		return {
			website: diversity ? settings.lambdaDomain * websiteWins ** 2 : 0,
			feed: diversity ? settings.lambdaFeed * feedWins ** 2 : 0,
			bonus: diversity && feedWins === 0 ? settings.noveltyBonus : 0
		};
	}

	const scoreNow = (base, terms) => ((base - terms.website) - terms.feed) + terms.bonus;

	/** The most an article can earn. */
	const scoreCeiling = (settings) => roundScore(settings.authorityWeight + settings.recencyWeight
		+ settings.substanceFull + settings.densityWeight + settings.noveltyBonus);

	/** What the selected row saves (its base and its 0 to 1 score) and the rank score the published day keeps. */
	function savedScores(parts, terms, settings) {
		const base = roundScore(((roundScore(parts.authority) + roundScore(parts.recency)) + roundScore(parts.delivery))
			+ roundScore(parts.substance.total));
		const points = ((base + roundScore(-terms.website)) + roundScore(-terms.feed)) + roundScore(terms.bonus);
		const ceiling = scoreCeiling(settings);
		const offset = settings.headlineCap;
		return {
			base,
			ceiling,
			score: roundScore(Math.min(1, Math.max(0, points) / ceiling)),
			rank: roundScore(Math.min(1, Math.max(0, base + offset) / (ceiling + offset)))
		};
	}

	/** The first gate that stops an article, in the order screening applies them; null when it can compete. */
	function gateFailure(article, settings) {
		if (article.published) {
			return { state: 'published', code: 'ALREADY_PUBLISHED', reason: 'Already published, so it is never scored again.' };
		}
		if (article.words < settings.minWords) {
			return { state: 'failed', code: 'REJECTED_SCREENING_MIN_WORDS',
				reason: `Failed a gate: ${article.words} words, the minimum is ${settings.minWords}.` };
		}
		if (article.age !== null && article.age > settings.ageCeilingHours) {
			return { state: 'failed', code: 'REJECTED_SCREENING_AGE_CEILING',
				reason: `Failed a gate: ${article.age} h old, the ceiling is ${settings.ageCeilingHours} h.` };
		}
		return null;
	}

	/** The band a published summary gets from its text-seen faithfulness score; null means not scored. */
	function gradeBand(score, settings) {
		if (score === null) return { band: 'medium', reason: 'not_scored' };
		if (score >= settings.bandHigh) return { band: 'high', reason: null };
		return { band: score >= settings.bandMedium ? 'medium' : 'low', reason: 'faithfulness' };
	}

	const RANK_SLOTS = 4;

	/** Made-up articles: `words` counts full paragraphs, `density` is names and numbers per sentence. */
	const RANK_POOL = Object.freeze([
		{ id: 'a1', title: 'Rate cut surprises markets', feed: 'Daily Globe: Business', site: 'dailyglobe.example', weight: 1, age: 1, pass: 1, words: 900, density: 1 },
		{ id: 'd1', title: 'Cabinet reshuffle announced', feed: 'Daily Globe: World', site: 'dailyglobe.example', weight: 1, age: 40, pass: 1, words: 800, density: 0.8 },
		{ id: 'a2', title: 'Central bank explains the cut', feed: 'Daily Globe: Business', site: 'dailyglobe.example', weight: 1, age: 3, pass: 1, words: 1100, density: 1 },
		{ id: 'b1', title: 'Port strike enters third day', feed: 'Harbour Times', site: 'harbourtimes.example', weight: 0.95, age: 2, pass: 1, words: 1100, density: 1 },
		{ id: 'e1', title: 'Stocks end flat', feed: 'Harbour Times', site: 'harbourtimes.example', weight: 0.95, age: 1, pass: 1, words: 120, density: 1 },
		{ id: 'w1', title: 'Floods cut rail lines', feed: 'Daily Globe: World', site: 'dailyglobe.example', weight: 1, age: 10, pass: 1, words: 1300, density: 1 },
		{ id: 'a3', title: 'What the cut means for borrowers', feed: 'Daily Globe: Business', site: 'dailyglobe.example', weight: 1, age: 6, pass: 1, words: 1500, density: 1 },
		{ id: 'f1', title: 'Election date is set', feed: 'Civic Wire', site: 'civicwire.example', weight: 1, age: 5, pass: 1, words: 700, density: 1, published: true },
		{ id: 'c1', title: 'New battery chemistry tested', feed: 'Lab Notes', site: 'labnotes.example', weight: 0.9, age: 4, pass: 1, words: 2400, density: 0.8 },
		{ id: 'b2', title: 'Shipping prices climb', feed: 'Harbour Times', site: 'harbourtimes.example', weight: 0.95, age: 9, pass: 1, words: 600, density: 1 }
	].map((article) => Object.freeze(article)));

	function winCounts(pool, pickedIds) {
		const websites = new Map();
		const feeds = new Map();
		for (const id of pickedIds) {
			const item = pool.find((candidate) => candidate.id === id);
			websites.set(item.site, (websites.get(item.site) ?? 0) + 1);
			feeds.set(item.feed, (feeds.get(item.feed) ?? 0) + 1);
		}
		return { websites, feeds };
	}

	/** Everyone not picked yet, best score first; an exact tie goes to the smaller id. */
	function scorePool(pool, pickedIds, settings, diversity) {
		const { websites, feeds } = winCounts(pool, pickedIds);
		return pool.filter((item) => !pickedIds.includes(item.id)).map((item) => {
			const terms = repeatTerms(websites.get(item.site) ?? 0, feeds.get(item.feed) ?? 0, settings, diversity);
			return { item, terms, score: scoreNow(item.base, terms) };
		}).sort((a, b) => b.score - a.score || (a.item.id < b.item.id ? -1 : 1));
	}

	/** The re-ranking as steps: gates, first scores, then each pick and the re-score that follows it. */
	function rankSteps(settings, diversity) {
		const pool = RANK_POOL.filter((article) => !gateFailure(article, settings))
			.map((article) => ({ ...article, base: baseScore(article, settings).base }));
		const slots = Math.min(RANK_SLOTS, pool.length);
		const picks = [];
		const steps = [
			{ kind: 'gates', title: 'Gates come first', picks: [] },
			{ kind: 'score', title: diversity ? 'Everyone gets a score' : 'Rank by base score only', picks: [] }
		];
		for (let turn = 1; turn <= slots; turn += 1) {
			const [winner, ...others] = scorePool(pool, picks.map((pick) => pick.id), settings, diversity);
			if (Math.max(0, winner.score) < settings.minSelectionScore * scoreCeiling(settings)) break;
			const rival = others.filter((entry) => entry.item.base > winner.item.base)
				.sort((a, b) => b.item.base - a.item.base)[0];
			picks.push({ id: winner.item.id, score: winner.score, terms: winner.terms });
			steps.push({ kind: 'pick', title: `Pick ${turn}: ${winner.item.title}`, winner, rival, picks: [...picks] });
			if (turn < slots) steps.push({ kind: 'rescore', title: 'Re-score everyone left', picks: [...picks] });
		}
		steps.push({ kind: 'done', title: picks.length < slots ? 'Nothing left scores enough' : 'The batch is full', picks: [...picks] });
		return { pool, steps };
	}

	root.plannerScore = Object.freeze({
		SETTINGS, readSettings, roundScore, substanceScore, baseScore, repeatTerms, scoreNow, scoreCeiling,
		savedScores, gateFailure, gradeBand, RANK_SLOTS, RANK_POOL, winCounts, scorePool, rankSteps
	});
})(globalThis);
