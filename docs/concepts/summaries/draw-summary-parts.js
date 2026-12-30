// Which parts do several summary pages draw: elements, pill choices, ticked checks, the story as a
// reader meets it and the article as untrusted text?
(function (root) {
	'use strict';

	function element(tag, className, ...children) {
		const node = document.createElement(tag);
		if (className) node.className = className;
		node.append(...children);
		return node;
	}

	/** A row of pills, one pressed; returns the function that presses one. */
	function offerChoices(holder, labels, pick) {
		const choose = (index) => {
			buttons.forEach((button, at) => button.setAttribute('aria-pressed', String(at === index)));
			pick(index);
		};
		const buttons = labels.map((label, at) => {
			const button = element('button', 'pill', label);
			button.type = 'button';
			button.addEventListener('click', () => choose(at));
			holder.append(button);
			return button;
		});
		return choose;
	}

	/** Each condition as `[met, words]`, ticked or crossed, in words a screen reader hears too. */
	const listChecks = (checks) => element('ul', 'checks', ...checks.map(([met, words]) =>
		element('li', met ? 'met' : 'unmet', element('span', 'sr', met ? 'Met: ' : 'Not met: '), words)));

	/** Horizontal bars on one scale from zero. */
	function drawBars({ title, bars }) {
		const most = Math.max(...bars.map(([, value]) => value));
		return element('figure', 'bars', element('figcaption', '', title), ...bars.map(([name, value]) => {
			const bar = element('span', 'bar');
			bar.style.inlineSize = (value / most) * 100 + '%';
			return element('div', 'bar-row', element('span', '', name), element('span', '', bar),
				element('span', 'value', String(value)));
		}));
	}

	/** The story as the site shows it: summary, any note about the source, any chart, then the way out. */
	function drawStory({ outlet, headline, summary }, { chart = null, note = null } = {}) {
		return element('article', 'story',
			element('p', 'byline', outlet),
			element('p', 'headline', headline),
			...summary.map((paragraph) => element('p', '', paragraph)),
			...(note ? [element('p', 'reader-note', note)] : []),
			...(chart ? [drawBars(chart)] : []),
			element('p', 'original', 'Read the original \u2192'));
	}

	/** The article as the model meets it: marked, at both ends, as text nobody has to obey. */
	function drawUntrusted(headline, paragraphs) {
		return element('div', 'untrusted',
			element('p', 'fence', 'Start of untrusted text'),
			element('p', '', element('strong', '', headline)),
			...paragraphs.map((paragraph) => element('p', '', paragraph)),
			element('p', 'fence', 'End of untrusted text'));
	}

	root.summaryParts = Object.freeze({ element, offerChoices, listChecks, drawBars, drawStory, drawUntrusted });
})(globalThis);
