// How do the topic pages decide what the topic run decides? Each rule mirrors the run's code, and a test holds them.
(function (root) {
	'use strict';

	const S = root.topicSettings;
	const HOUR_MS = 3600000;
	const DAY_MS = 86400000;
	// The page's stand-in for the tree's typical gap between report days; a run measures it.
	const TYPICAL_GAP_DAYS = 1;

	/** Whether a new story cluster joins an event: the founder floor and most of its newest reports. */
	function decideJoin(founder, members) {
		const rule = S.join;
		const passes = members.map(({ similarity, shared }) => similarity >= rule.linkSimilarity
			|| (similarity >= rule.anchoredSimilarity && shared >= rule.anchoredShared));
		const passed = passes.filter(Boolean).length;
		const founderOk = founder >= rule.founderFloor;
		const majority = passed * 2 > members.length;
		return { passes, passed, founderOk, majority, joins: founderOk && majority };
	}

	const median = (values) => {
		const sorted = [...values].sort((a, b) => a - b);
		const middle = Math.floor(sorted.length / 2);
		return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
	};

	/** An event's fading time in days, from the whole days that brought it a report. */
	function fadingTime(reportDays) {
		const f = S.fade;
		const days = [...new Set(reportDays)].sort((a, b) => a - b);
		const gaps = days.slice(1).map((day, i) => day - days[i]);
		const gap = gaps.length === 0 ? TYPICAL_GAP_DAYS
			: (gaps.length * median(gaps) + f.tauPriorGaps * TYPICAL_GAP_DAYS) / (gaps.length + f.tauPriorGaps);
		return Math.min(f.tauMax, Math.max(f.tauMin, f.tauMultiple * gap));
	}

	const activityAt = (times, tau, instant) =>
		times.reduce((sum, at) => (at > instant ? sum : sum + Math.exp((at - instant) / (tau * DAY_MS))), 0);

	function nextState(previous, activity, silenceDays, tau, held) {
		const f = S.fade;
		const silence = Math.max(f.dormantAfterDays, f.dormantAfterTaus * tau);
		if (!held && activity < f.dormantBelow && silenceDays > silence) return 'dormant';
		if (previous === 'active') return activity < f.activeExit ? 'fading' : 'active';
		if (activity >= f.activeEnter) return 'active';
		return previous === 'fading' ? 'fading' : 'emerging';
	}

	/**
	 * One event day by day, from how many reports each day brought: reports land at noon UTC and are measured at 23:00.
	 * A report after it went dormant brings it back if it had reports enough to leave a signature, else starts anew.
	 */
	function followEvent(counts) {
		let since = 0;
		let state = null;
		let dormant = false;
		let signed = false;
		return counts.map((count, day) => {
			const now = day * DAY_MS + 23 * HOUR_MS;
			let note = null;
			if (count > 0 && dormant) {
				note = signed ? 'returned' : 'restarted';
				since = day;
				state = null;
				dormant = false;
			}
			const times = [];
			const reportDays = [];
			for (let at = since; at <= day; at++) {
				if (counts[at] > 0) reportDays.push(at);
				for (let i = 0; i < counts[at]; i++) times.push(at * DAY_MS + 12 * HOUR_MS);
			}
			if (dormant || times.length === 0) {
				return { day, since, count, activity: null, tau: null, state: dormant ? 'dormant' : null, note };
			}
			const tau = fadingTime(reportDays);
			const activity = activityAt(times, tau, now);
			const silence = (now - times[times.length - 1]) / DAY_MS;
			const held = day - reportDays[reportDays.length - 1] < S.windowDays;
			state = nextState(state, activity, silence, tau, held);
			if (state === 'dormant') {
				dormant = true;
				signed = signed || times.length >= S.fade.signatureReports;
			}
			return { day, since, count, activity, tau, state, note };
		});
	}

	/**
	 * Is a topic hot at 23:00 on the last day? `counts` are reports a day, oldest first, all of one event, each day's
	 * from that many different publishers.
	 */
	function rankTopic(counts, wasHot) {
		const hot = S.hot;
		const reports = counts.flatMap((count, day) =>
			Array.from({ length: count }, (_, publisher) => ({ at: day * DAY_MS + 12 * HOUR_MS, publisher, day })));
		const now = (counts.length - 1) * DAY_MS + 23 * HOUR_MS;
		const times = reports.map((report) => report.at);
		const tau = fadingTime(reports.map((report) => report.day));
		const current = activityAt(times, tau, now);
		const usual = median(Array.from({ length: hot.baselineDays }, (_, back) =>
			activityAt(times, tau, now - (back + 1) * DAY_MS)));
		const within = (hours) => reports.filter((report) => report.at > now - hours * HOUR_MS && report.at <= now);
		const recent = within(hot.publisherHours);
		const publishers = new Set(recent.map((report) => report.publisher)).size;
		const eventPublishers = new Set(within(hot.eventHours).map((report) => report.publisher)).size;
		const enters = current >= hot.activityRatio * usual && publishers >= hot.minPublishers;
		const stays = wasHot && current >= hot.exitRatio * usual && recent.length > 0;
		return {
			current, usual, ratio: usual > 0 ? current / usual : null, publishers, eventPublishers, enters, stays,
			hotTopic: current > 0 && (enters || stays),
			hotEvent: reports.length >= hot.eventPublishers && eventPublishers >= hot.eventPublishers
		};
	}

	/** Why this run fits the topics again, or null to keep them and only place new events. */
	function planRun({ changed, noTopics, daysSinceFit, newClusters, unplacedShare }) {
		const cadence = S.cadence;
		if (changed) return 'recipe_changed';
		if (noTopics) return 'first_run';
		if (newClusters >= cadence.driftClusters && unplacedShare > cadence.driftShare) return 'drift';
		return daysSinceFit >= cadence.fitEveryDays ? 'scheduled' : null;
	}

	const FUNCTION_WORDS = new Set('a an and against amid as at between by for from in into of on or over the to under versus vs with'.split(' '));
	const wordsIn = (text) => text.normalize('NFKC').match(/[\p{L}\p{M}\p{N}]+(?:['\u2019.][\p{L}\p{M}\p{N}]+)*/gu) ?? [];
	const plainWord = (word) => word.toLowerCase().replace(/['\u2019]s$/u, '').replace(/['\u2019.]/gu, '');

	/** The spellings a word may stand for once a plural or tense ending comes off. */
	function wordForms(word) {
		const plain = plainWord(word);
		const forms = [plain];
		if (plain.length > 4 && plain.endsWith('ies')) forms.push(plain.slice(0, -3) + 'y');
		if (/(?:s|x|z|ch|sh|o)es$/u.test(plain)) forms.push(plain.slice(0, -2));
		if (plain.length > 3 && plain.endsWith('s') && !plain.endsWith('ss')) forms.push(plain.slice(0, -1));
		for (const base of [/^(.{3,})ing$/u.exec(plain)?.[1], /^(.{3,})ed$/u.exec(plain)?.[1]]) {
			if (base === undefined) continue;
			forms.push(base, base + 'e');
			if (/([bdgmnprt])\1$/u.test(base)) forms.push(base.slice(0, -1));
		}
		return forms;
	}

	const nameKey = (name) => [...new Set(wordsIn(name).filter((word) => !FUNCTION_WORDS.has(word.toLowerCase()))
		.map((word) => plainWord(word).replace(/(?<=..)s$/u, '')))].sort().join(' ');

	/** The name check: short plain text, every content word used by two story clusters, held by no other topic. */
	function checkName(name, clusters, taken) {
		const rule = S.names;
		const used = clusters.map((texts) => {
			const all = new Set();
			const capitalized = new Set();
			for (const word of texts.flatMap(wordsIn)) {
				for (const form of wordForms(word)) {
					all.add(form);
					if (/^\p{Lu}/u.test(word)) capitalized.add(form);
				}
			}
			return { all, capitalized };
		});
		const needed = Math.max(1, Math.min(rule.wordSupport, clusters.length));
		const words = wordsIn(name).filter((word) => !FUNCTION_WORDS.has(word.toLowerCase())).map((word) => {
			const forms = wordForms(word);
			const acronym = /^(?:\p{Lu}\.?){2,}$/u.test(word);
			const held = used.filter((cluster) => forms.some((form) => (acronym ? cluster.capitalized : cluster.all).has(form)));
			return { word, clusters: held.length, needed, ok: held.length >= needed };
		});
		const count = name.split(' ').filter(Boolean).length;
		const short = count > 0 && count <= rule.words;
		const plain = /^[\p{L}\p{M}\p{N} '\u2019&.-]+$/u.test(name)
			&& !name.replace(/(?<![\p{L}\p{N}])\p{Lu}\./gu, '').includes('.') && nameKey(name) !== '';
		const supported = words.every((word) => word.ok);
		const unique = !taken.map(nameKey).includes(nameKey(name));
		const result = !short || !plain ? 'refused_title' : !supported ? 'unsupported_word'
			: !unique ? 'duplicate_name' : 'passed';
		return { result, count, short, plain, supported, unique, words };
	}

	/** Whether the home page shows the pill, and each condition that gate reads. */
	function openGate({ cleanDays, judged, confirmed }) {
		const hot = S.hot;
		const share = judged === 0 ? null : confirmed / judged;
		const clean = cleanDays >= hot.cleanDays;
		const enough = judged >= hot.judgedStories;
		const right = share !== null && share >= hot.judgedShare;
		return { open: clean && enough && right, share, clean, enough, right };
	}

	/** The conditions a tried join setting must pass, in the order the run checks them. */
	const TRIAL_CHECKS = Object.freeze([
		['enoughCases', 'Enough judged joins to another event on the tune window'],
		['surelyFewerWrong', 'Wrong joins surely fall on the tune window'],
		['missedUnderCeiling', 'Missed joins stay under the ceiling'],
		['groupingNotWorse', 'Neither whole-event grouping score is surely worse'],
		['weakestNotWorse', 'The weakest link between an event\'s reports is not surely worse'],
		['holdoutNotWorse', 'No more wrong joins on the holdout window']
	].map(([key, label]) => Object.freeze({ key, label })));

	function decideTrial(passed) {
		const failed = TRIAL_CHECKS.find(({ key }) => !passed[key]);
		return { adopted: !failed, failed: failed?.key ?? null };
	}

	root.topicRules = Object.freeze({
		decideJoin, fadingTime, followEvent, rankTopic, planRun, checkName, openGate, TRIAL_CHECKS, decideTrial
	});
})(globalThis);
