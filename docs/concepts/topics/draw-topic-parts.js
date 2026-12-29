// Which parts do several topic pages draw: elements, the numbers in their text, choices, verdicts and checklists?
(function (root) {
	'use strict';

	const SVG = 'http://www.w3.org/2000/svg';
	const settings = root.topicSettings;
	// Only the site's copy of the page list names the site around the docs; a checkout has none to link to.
	const siteRoot = root.docsSite ? new URL('../../../', document.currentScript.src) : null;
	const numbers = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });

	function fill(node, attributes, children) {
		for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
		node.append(...children);
		return node;
	}

	function element(tag, className, ...children) {
		return fill(document.createElement(tag), className ? { class: className } : {}, children);
	}

	const svg = (tag, attributes, ...children) => fill(document.createElementNS(SVG, tag), attributes, children);

	const percent = (value) => Math.round(value * 100) + '%';

	/** Writes the setting each `data-setting="group.name"` element names, as a share under `data-format="percent"`. */
	function fillSettings() {
		for (const node of document.querySelectorAll('[data-setting]')) {
			const value = node.dataset.setting.split('.').reduce((held, key) => held[key], settings);
			node.textContent = node.dataset.format === 'percent' ? percent(value)
				: typeof value === 'number' ? numbers.format(value) : value;
		}
	}

	/** A row of pills, one pressed. `release` unpresses them all, for when the reader changes the example by hand. */
	function offerChoices(holder, labels, pick) {
		const press = (index) => buttons.forEach((button, at) => button.setAttribute('aria-pressed', String(at === index)));
		const choose = (index) => {
			press(index);
			pick(index);
		};
		const buttons = labels.map((label, at) => {
			const button = element('button', 'pill', label);
			button.type = 'button';
			button.addEventListener('click', () => choose(at));
			holder.append(button);
			return button;
		});
		return { choose, release: () => press(-1) };
	}

	/** A verdict box: a short answer in a tone of yes, no or wait, then why. */
	function showVerdict(holder, tone, answer, ...why) {
		holder.dataset.tone = tone;
		holder.replaceChildren(element('p', 'answer', answer), ...why);
	}

	/** Each condition a rule reads, ticked or crossed, in words a screen reader hears too. */
	const listChecks = (checks) => element('ul', 'checks', ...checks.map(([ok, ...text]) => {
		const item = element('li', ok ? 'met' : 'unmet', element('span', 'sr', ok ? 'Met: ' : 'Not met: '), ...text);
		return item;
	}));

	/** A link to a page of the site itself, or plain text in a checkout. */
	function siteLink(path, text) {
		if (!siteRoot) return document.createTextNode(text);
		return fill(document.createElement('a'), { href: new URL(path, siteRoot).href }, [text]);
	}

	root.topicParts = Object.freeze({ element, svg, percent, fillSettings, offerChoices, showVerdict, listChecks, siteLink });
})(globalThis);
