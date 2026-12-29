// What does the left rail list: every docs page, and the headings of the page on screen?
(function (root) {
	'use strict';

	const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

	function link(href, text, className) {
		const anchor = document.createElement('a');
		anchor.href = href;
		anchor.textContent = text;
		if (className) anchor.className = className;
		return anchor;
	}

	/** The page's h2s as a nested list; `data-rail` gives a heading a shorter or steadier name. */
	function listHeadings() {
		const headings = [...document.querySelectorAll('main h2')];
		const list = document.createElement('ul');
		list.className = 'rail-headings';
		const links = headings.map((heading) => {
			const name = heading.dataset.rail ?? heading.textContent.trim();
			heading.id ||= slug(name);
			const item = document.createElement('li');
			const anchor = link('#' + heading.id, name);
			item.append(anchor);
			list.append(item);
			return anchor;
		});
		return { headings, links, list };
	}

	/** Mark the heading the reader is under, and the last one once the page is scrolled to its end. */
	function followScroll(headings, links) {
		let queued = false;
		const mark = () => {
			queued = false;
			const line = document.querySelector('.docs-header').offsetHeight + 96;
			let active = -1;
			headings.forEach((heading, at) => {
				if (heading.getBoundingClientRect().top <= line) active = at;
			});
			if (scrollY > 0 && innerHeight + scrollY >= document.documentElement.scrollHeight - 2) active = headings.length - 1;
			links.forEach((anchor, at) => {
				if (at === active) anchor.setAttribute('aria-current', 'location');
				else anchor.removeAttribute('aria-current');
			});
		};
		const queue = () => {
			if (!queued) {
				queued = true;
				requestAnimationFrame(mark);
			}
		};
		addEventListener('scroll', queue, { passive: true });
		addEventListener('resize', queue);
		mark();
	}

	root.drawDocsRail = function (rail, sections, here, docsRoot) {
		for (const section of sections) {
			if (section.title) {
				const title = document.createElement('p');
				title.className = 'rail-section';
				title.textContent = section.title;
				title.style.setProperty('--tone', 'var(--glyph-tone-' + section.tone + ')');
				rail.append(title);
			}
			const list = document.createElement('ul');
			for (const page of section.pages) {
				const item = document.createElement('li');
				const anchor = link(new URL(page.path, docsRoot).href, page.name, 'rail-page');
				item.append(anchor);
				list.append(item);
				if (page !== here) continue;
				anchor.setAttribute('aria-current', 'page');
				// The docs home's headings repeat the sections listed under it.
				if (page.path === 'index.html') continue;
				const { headings, links, list: nested } = listHeadings();
				if (!headings.length) continue;
				item.append(nested);
				followScroll(headings, links);
			}
			rail.append(list);
		}
		// Following a link on a phone closes the drawer it sits in.
		rail.addEventListener('click', (event) => {
			if (event.target.closest('a') && rail.matches(':popover-open')) rail.hidePopover();
		});
	};
})(globalThis);
