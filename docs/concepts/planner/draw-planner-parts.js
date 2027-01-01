// Which parts do several planner pages draw: elements, the step player, and the settings they compute with?
(function (root) {
	'use strict';

	const STORE = 'idhazh:planner-settings';
	const STEP_PLAY_MS = 5000;
	const count = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });

	function element(tag, className, ...children) {
		const node = document.createElement(tag);
		if (className) node.className = className;
		node.append(...children);
		return node;
	}

	/** Back, play and next over a list of steps; playing advances until the last one. */
	function createStepPlayer({ back, play, next, playLabel, replayLabel, length, render }) {
		let index = 0;
		let timer = null;
		let playing = false;
		const sync = () => {
			back.disabled = index === 0;
			next.disabled = index === length() - 1;
			play.setAttribute('aria-pressed', String(playing));
			play.textContent = playing ? 'Pause' : index === length() - 1 ? replayLabel : playLabel;
		};
		const player = {
			get index() {
				return index;
			},
			show(target, animate = true) {
				index = Math.max(0, Math.min(target, length() - 1));
				render(index, animate);
				sync();
			},
			stop() {
				clearTimeout(timer);
				playing = false;
				sync();
			}
		};
		const schedule = () => {
			timer = setTimeout(() => {
				player.show(index + 1);
				if (index < length() - 1) schedule();
				else player.stop();
			}, STEP_PLAY_MS);
		};
		back.addEventListener('click', () => {
			player.stop();
			player.show(index - 1);
		});
		next.addEventListener('click', () => {
			player.stop();
			player.show(index + 1);
		});
		play.addEventListener('click', () => {
			if (playing) {
				player.stop();
				return;
			}
			if (index === length() - 1) player.show(0, false);
			playing = true;
			sync();
			schedule();
		});
		return player;
	}

	// What an element with `data-setting` says.
	const SETTING_TEXT = {
		articleLimit: (s) => count.format(s.articleLimit),
		minSelectionScore: (s) => s.minSelectionScore.toFixed(2),
		ageCeiling: (s) => s.ageCeilingHours + ' h',
		minWords: (s) => count.format(s.minWords) + ' words',
		minWordsCount: (s) => count.format(s.minWords),
		bandMedium: (s) => s.bandMedium.toFixed(2),
		bandHigh: (s) => s.bandHigh.toFixed(2),
		headlineCap: (s) => s.headlineCap.toFixed(2),
		reliabilityWindow: (s) => s.reliabilityWindowDays + ' days',
		restChecks: (s) => String(s.restChecks),
		restHours: (s) => s.restHours + ' h',
		restRule: (s) => `${s.restChecks} known consecutive failed checks start a ${s.restHours}-hour rest`,
		retirementRule: (s) =>
			`${s.retirementChecks} confirmed failed recovery checks and ${s.retirementAgeHours} hours in the failure episode`
	};

	function readStored() {
		try {
			const stored = JSON.parse(sessionStorage.getItem(STORE));
			return stored && Object.keys(root.plannerScore.SETTINGS).every((name) => name in stored) ? stored : null;
		} catch {
			return null;
		}
	}
	function store(settings) {
		try {
			if (settings) sessionStorage.setItem(STORE, JSON.stringify(settings));
			else sessionStorage.removeItem(STORE);
		} catch {
			/* Some browsers refuse storage on a file opened from disk; the files then apply to this page only. */
		}
	}

	/**
	 * Says where the page's numbers come from, and lets a reader load other config files for this tab.
	 * `draw` runs once now and again each time the settings change.
	 */
	function offerSettings(holder, draw) {
		const { SETTINGS, readSettings } = root.plannerScore;
		const state = element('span', '');
		state.setAttribute('role', 'status');
		const input = element('input', '');
		input.type = 'file';
		input.multiple = true;
		input.accept = '.json,application/json';
		const load = element('label', 'pill file-pill', 'Try other config files', input);
		const reset = element('button', 'pill', 'Use the committed settings');
		reset.type = 'button';
		holder.classList.add('settings-source');
		holder.append(element('p', '', 'Numbers follow feed-ingest-plan.json and idhazh.json, held there by a test. ', state),
			element('div', 'actions', load, reset));

		function apply(settings, message) {
			delete state.dataset.state;
			state.textContent = message;
			reset.hidden = !message;
			for (const node of document.querySelectorAll('[data-setting]')) {
				node.textContent = SETTING_TEXT[node.dataset.setting](settings);
			}
			draw(settings);
		}

		input.addEventListener('change', async () => {
			try {
				const files = [...input.files];
				const planner = files.find((file) => file.name === 'feed-ingest-plan.json');
				const digest = files.find((file) => file.name === 'idhazh.json');
				if (!planner || !digest) throw new Error('Choose feed-ingest-plan.json and idhazh.json together.');
				const settings = readSettings(JSON.parse(await planner.text()), JSON.parse(await digest.text()));
				store(settings);
				apply(settings, 'Showing the settings in your files.');
			} catch (error) {
				state.dataset.state = 'error';
				state.textContent = error instanceof TypeError ? 'Those files are not the two config files.' : error.message;
			} finally {
				input.value = '';
			}
		});
		reset.addEventListener('click', () => {
			store(null);
			apply(SETTINGS, '');
		});

		const stored = readStored();
		if (stored) apply(stored, 'Showing the files you loaded in this tab.');
		else apply(SETTINGS, '');
	}

	root.plannerParts = Object.freeze({ count, element, createStepPlayer, offerSettings });
})(globalThis);
