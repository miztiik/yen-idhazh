// What score does a story earn, and which stories lead? The explainer pages' copy of services/top-stories;
// a test there runs the example day below through the real scorer and fails when the two disagree.
(function (root) {
	'use strict';

	const PARTS = Object.freeze([
		{ key: 'reach', name: 'Newsrooms, two days' },
		{ key: 'today', name: 'Newsrooms today' },
		{ key: 'freshness', name: 'Freshness' },
		{ key: 'article', name: 'Article score' },
		{ key: 'watched', name: 'Watched subject' }
	]);

	const DEFAULTS = Object.freeze({
		weights: Object.freeze({ reach: 0.35, today: 0.25, freshness: 0.15, article: 0.15, watched: 0.1 }),
		fullNewsrooms: 20,
		coveredFloor: 3,
		subjectFloor: 3,
		slots: 5,
		minimumSlots: 3,
		perSection: 2,
		yesterdaySeats: 1,
		freshness: Object.freeze({ offsetHours: 6, scaleHours: 24, decayAtScale: 0.5 })
	});

	/** 0 for one newsroom, 1 from `full` newsrooms up, on a log scale. */
	function newsroomShare(newsrooms, full) {
		return Math.min(1, Math.log(newsrooms) / Math.log(full));
	}

	/** 1 up to the offset, then a bell curve that reaches `decayAtScale` one scale later. */
	function freshnessShare(hours, curve) {
		const past = Math.max(0, hours) - curve.offsetHours;
		if (curve.decayAtScale >= 1 || past <= 0) return 1;
		const sigmaSquared = -(curve.scaleHours ** 2) / (2 * Math.log(curve.decayAtScale));
		return Math.exp(-(past ** 2) / (2 * sigmaSquared));
	}

	/** Share of the other candidates whose article score is lower. */
	function articleShare(score, scores) {
		if (scores.length === 1) return 1;
		return scores.filter((other) => other < score).length / (scores.length - 1);
	}

	/** Each part's share times its weight; the score is their sum. */
	function scoreParts(shares, weights) {
		const points = {};
		for (const { key } of PARTS) points[key] = weights[key] * shares[key];
		const total = PARTS.reduce((sum, { key }) => sum + points[key], 0);
		return { points, score: Math.min(1, total) };
	}

	function qualifiedSubjects(stories, settings) {
		const feeds = new Map();
		for (const story of stories) {
			if (!story.subject) continue;
			const named = feeds.get(story.subject) ?? new Set();
			feeds.set(story.subject, named.add(story.feed));
		}
		return new Set([...feeds].filter(([, named]) => named.size >= settings.subjectFloor).map(([name]) => name));
	}

	/** The best article score in each section, whatever else is true of the story. */
	function sectionLeads(stories) {
		const best = new Map();
		for (const story of stories) {
			if (!story.section) continue;
			const held = best.get(story.section);
			if (!held || story.articleScore > held.articleScore) best.set(story.section, story);
		}
		return new Set([...best.values()].map((story) => story.id));
	}

	/** Why a story may lead; null when nothing true can be said. */
	function reasonToLead(story, qualified, leads, settings) {
		if (story.newsrooms >= settings.coveredFloor) return `${story.newsrooms} newsrooms covered it`;
		if (story.subject && qualified.has(story.subject)) return `Several stories today are about ${story.subject}`;
		if (story.subject) return `${story.subject} is watched`;
		if (story.carriedBy >= 2) return `The same report came through ${story.carriedBy} feeds`;
		if (leads.has(story.id)) return 'The strongest story in its section';
		return null;
	}

	/** Score every story that may lead, then fill the slots under the variety caps. */
	function rankStories(stories, settings) {
		const qualified = qualifiedSubjects(stories, settings);
		const leads = sectionLeads(stories);
		const held = [];
		const candidates = [];
		for (const story of stories) {
			if (story.band === 'low') {
				held.push({ story, refusal: 'not-confident' });
				continue;
			}
			const reason = reasonToLead(story, qualified, leads, settings);
			if (reason === null) held.push({ story, refusal: 'no-reason' });
			else candidates.push({ story, reason });
		}
		const articleScores = candidates.map(({ story }) => story.articleScore);
		for (const candidate of candidates) {
			const { story } = candidate;
			candidate.shares = {
				reach: newsroomShare(story.newsrooms, settings.fullNewsrooms),
				today: newsroomShare(story.newsroomsToday, settings.fullNewsrooms),
				freshness: freshnessShare(story.hoursOld, settings.freshness),
				article: articleShare(story.articleScore, articleScores),
				watched: story.subject && qualified.has(story.subject) ? 1 : 0
			};
			Object.assign(candidate, scoreParts(candidate.shares, settings.weights));
		}
		candidates.sort(
			(a, b) =>
				b.score - a.score ||
				b.story.carriedBy - a.story.carriedBy ||
				(a.story.band === 'high' ? 0 : 1) - (b.story.band === 'high' ? 0 : 1) ||
				a.story.hoursOld - b.story.hoursOld ||
				a.story.id.localeCompare(b.story.id)
		);

		const chosen = [];
		const perSection = new Map();
		const feeds = new Set();
		const subjects = new Set();
		const refusalOf = ({ story }) => {
			if (chosen.length >= settings.slots) return 'block-full';
			if (story.section && (perSection.get(story.section) ?? 0) >= settings.perSection) return 'section-full';
			if (feeds.has(story.feed)) return 'same-feed';
			if (story.subject && subjects.has(story.subject)) return 'same-subject';
			return null;
		};
		const accept = (candidate) => {
			const { story } = candidate;
			chosen.push(candidate);
			if (story.section) perSection.set(story.section, (perSection.get(story.section) ?? 0) + 1);
			feeds.add(story.feed);
			if (story.subject) subjects.add(story.subject);
		};
		const setAside = [];
		let fromYesterday = 0;
		for (const candidate of candidates) {
			const refusal = refusalOf(candidate);
			if (refusal) held.push({ ...candidate, refusal });
			else if (candidate.story.headlineFromYesterday && fromYesterday >= settings.yesterdaySeats) {
				setAside.push(candidate);
			} else {
				accept(candidate);
				if (candidate.story.headlineFromYesterday) fromYesterday += 1;
			}
		}
		for (const candidate of setAside) {
			const refusal = refusalOf(candidate);
			if (refusal) held.push({ ...candidate, refusal, setAside: true });
			else accept(candidate);
		}
		return { chosen, held, belowMinimum: chosen.length < settings.minimumSlots };
	}

	/**
	 * Made-up stories. `newsrooms` counts today and the last earlier day, `newsroomsToday` today only,
	 * `hoursOld` is the age of the newest report, and `articleScore` is the planner's 0-to-1 score.
	 */
	const EXAMPLE_DAY = Object.freeze(
		[
			['border', 'Border crossing standoff enters a second day', 'world', 'world-wire', 16, 8, 1, 0.82],
			['strike', 'Strike on island base draws condemnation', 'world', 'global-desk', 10, 10, 2, 0.9],
			['damage', 'Island government disputes damage reports', 'world', 'harbour-post', 7, 5, 3, 0.88],
			['chips', 'Chip export rules tighten for a third country', 'ai', 'tech-daily', 6, 6, 2, 0.76, 'chip export rules'],
			['devices', 'Chip export rules rattle device makers', 'business-economy', 'market-ledger', 5, 4, 4, 0.72, 'chip export rules'],
			['review', 'Second lab joins the chip export rules review', 'ai', 'science-wire', 2, 2, 5, 0.55, 'chip export rules'],
			['dam', 'Court reopens the dam safety case', 'india', 'district-post', 15, 4, 10, 0.61, null, true],
			['rail', 'Rail fare review promises cheaper passes', 'india', 'metro-news', 15, 3, 9, 0.58, null, true],
			['storm', 'Coast braces for a record storm surge', 'climate', 'tech-daily', 5, 5, 2, 0.8],
			['grid', 'Grid operator warns of evening shortfalls', 'energy', 'power-brief', 4, 4, 7, 0.64],
			['ice', 'Telescope spots a distant ice world', 'science', 'orbit-review', 1, 1, 3, 0.92],
			['recap', 'Start-up recap: five things to know', 'business-economy', 'startup-notes', 1, 1, 1, 0.35],
			['rumour', 'Unverified claim about a minister spreads', 'world', 'rumour-feed', 4, 4, 1, 0.7]
		].map(([id, title, section, feed, newsrooms, newsroomsToday, hoursOld, articleScore, subject, yesterday]) =>
			Object.freeze({
				id, title, section, feed, newsrooms, newsroomsToday, hoursOld, articleScore,
				subject: subject ?? null,
				headlineFromYesterday: yesterday === true,
				band: id === 'rumour' ? 'low' : 'high',
				carriedBy: 1
			})
		)
	);

	root.topStoryScore = Object.freeze({
		PARTS, DEFAULTS, EXAMPLE_DAY, newsroomShare, freshnessShare, articleShare, scoreParts, rankStories
	});
})(globalThis);
