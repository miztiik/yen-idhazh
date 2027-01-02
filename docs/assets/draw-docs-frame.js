// Which frame does every docs page get: theme, header, contents bar, rail, previous/next and footer?
(function () {
	'use strict';
	// The site's own theme key, so one choice covers the site and the docs when they share an origin.
	const THEME_KEY = 'idhazh:theme';
	const html = document.documentElement;
	const docsRoot = new URL('../', document.currentScript.src);

	const ICONS = {
		sun: '<g transform="scale(0.09375)" fill="currentColor"><path d="M184,128a56,56,0,1,1-56-56A56,56,0,0,1,184,128Z" opacity="0.2"/><path d="M120,40V16a8,8,0,0,1,16,0V40a8,8,0,0,1-16,0Zm72,88a64,64,0,1,1-64-64A64.07,64.07,0,0,1,192,128Zm-16,0a48,48,0,1,0-48,48A48.05,48.05,0,0,0,176,128ZM58.34,69.66A8,8,0,0,0,69.66,58.34l-16-16A8,8,0,0,0,42.34,53.66Zm0,116.68-16,16a8,8,0,0,0,11.32,11.32l16-16a8,8,0,0,0-11.32-11.32ZM192,72a8,8,0,0,0,5.66-2.34l16-16a8,8,0,0,0-11.32-11.32l-16,16A8,8,0,0,0,192,72Zm5.66,114.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32-11.32ZM48,128a8,8,0,0,0-8-8H16a8,8,0,0,0,0,16H40A8,8,0,0,0,48,128Zm80,80a8,8,0,0,0-8,8v24a8,8,0,0,0,16,0V216A8,8,0,0,0,128,208Zm112-88H216a8,8,0,0,0,0,16h24a8,8,0,0,0,0-16Z"/></g>',
		moon: '<g transform="scale(0.09375)" fill="currentColor"><path d="M227.89,147.89A96,96,0,1,1,108.11,28.11,96.09,96.09,0,0,0,227.89,147.89Z" opacity="0.2"/><path d="M233.54,142.23a8,8,0,0,0-8-2,88.08,88.08,0,0,1-109.8-109.8,8,8,0,0,0-10-10,104.84,104.84,0,0,0-52.91,37A104,104,0,0,0,136,224a103.09,103.09,0,0,0,62.52-20.88,104.84,104.84,0,0,0,37-52.91A8,8,0,0,0,233.54,142.23ZM188.9,190.34A88,88,0,0,1,65.66,67.11a89,89,0,0,1,31.4-26A106,106,0,0,0,96,56,104.11,104.11,0,0,0,200,160a106,106,0,0,0,14.92-1.06A89,89,0,0,1,188.9,190.34Z"/></g>',
		contents: '<path d="M4 6h16M4 12h16M4 18h10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
		home: '<path d="M3 11 12 4l9 7v9H3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
		back: '<path d="m15 18-6-6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
		source: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
		top: '<path d="m18 15-6-6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
	};

	function storedTheme() {
		try {
			return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
		} catch {
			return 'dark';
		}
	}
	function keepTheme(value) {
		try {
			localStorage.setItem(THEME_KEY, value);
		} catch {
			/* Some browsers refuse storage on a file opened from disk; the choice then lasts for this page. */
		}
	}
	// Set before the first paint so a light reader does not see a dark flash.
	html.dataset.theme = storedTheme();

	function el(tag, attributes, ...children) {
		const node = document.createElement(tag);
		for (const [name, value] of Object.entries(attributes ?? {})) node.setAttribute(name, value);
		node.append(...children);
		return node;
	}
	function icon(name, size) {
		const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
		svg.setAttribute('viewBox', '0 0 24 24');
		svg.setAttribute('width', size);
		svg.setAttribute('height', size);
		svg.setAttribute('aria-hidden', 'true');
		svg.innerHTML = ICONS[name];
		return svg;
	}

	/** The page on screen, matched against the list; a folder address means its index page. */
	function findCurrentPage(pages) {
		const here = new URL(location.href);
		here.hash = '';
		here.search = '';
		if (here.pathname.endsWith('/')) here.pathname += 'index.html';
		return pages.findIndex((page) => new URL(page.path, docsRoot).href === here.href);
	}

	function switchTheme() {
		html.dataset.theme = html.dataset.theme === 'dark' ? 'light' : 'dark';
		keepTheme(html.dataset.theme);
	}

	function themeButton() {
		const button = el('button', { type: 'button', class: 'icon-button' });
		const draw = () => {
			const next = html.dataset.theme === 'dark' ? 'light' : 'dark';
			button.replaceChildren(icon(next === 'light' ? 'sun' : 'moon', 18));
			button.setAttribute('aria-label', 'Switch to the ' + next + ' theme');
			button.title = 'Switch to the ' + next + ' theme';
		};
		button.addEventListener('click', () => {
			switchTheme();
			draw();
		});
		draw();
		return button;
	}

	function pager(pages, at) {
		const nav = el('nav', { class: 'docs-pager', 'aria-label': 'Previous and next page' });
		const sectionName = (page) => (page.section.title && page.section !== pages[at].section ? page.section.title + ': ' : '');
		for (const [step, rel, label] of [[-1, 'prev', 'Previous'], [1, 'next', 'Next']]) {
			const page = pages[at + step];
			if (!page) continue;
			nav.append(el('a', { href: new URL(page.path, docsRoot).href, rel },
				el('small', {}, label), el('span', {}, sectionName(page) + page.name)));
		}
		return nav;
	}

	// The site's own menu, drawn when the site was built, so a docs page offers what every other page does.
	function siteMenu(markup, siteHome) {
		const button = el('button', { type: 'button', class: 'menu-button', popovertarget: 'site-menu', 'aria-label': 'Menu', title: 'Menu' },
			el('span', { class: 'burger', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')));
		const holder = document.createElement('template');
		holder.innerHTML = markup;
		const menu = holder.content.firstElementChild;
		for (const link of menu.querySelectorAll('a[href]')) link.href = new URL(link.getAttribute('href'), siteHome).href;
		for (const image of menu.querySelectorAll('img[src]')) image.src = new URL(image.getAttribute('src'), siteHome).href;
		menu.querySelector('[data-theme-toggle]').addEventListener('click', switchTheme);
		return [button, menu];
	}

	document.addEventListener('DOMContentLoaded', () => {
		const sections = window.docsSections;
		const pages = sections.flatMap((section) => section.pages.map((page) => ({ ...page, section, entry: page })));
		const at = findCurrentPage(pages);
		const page = pages[at];
		const home = new URL('index.html', docsRoot).href;
		// Only the site's copy of the page list names the site around the docs; a checkout has none.
		const site = window.docsSite;
		const siteHome = site ? new URL(site.home, docsRoot).href : null;

		const header = el('header', { class: 'site-bar docs-header' },
			el('div', { class: 'identity' },
				...(siteHome ? siteMenu(site.menu, siteHome) : []),
				el('a', { class: 'wordmark', href: siteHome ?? home }, 'Yen Idhazh'),
				el('span', { class: 'bar-rule', 'aria-hidden': 'true' }),
				el('a', { class: 'bar-label', href: home }, 'Docs')),
			// The site's menu holds the theme switch; a checkout has no menu, so its bar does.
			...(siteHome ? [] : [themeButton()]));

		const rail = el('nav', { id: 'docs-rail', class: 'docs-rail', popover: '', 'aria-label': 'Docs' });
		const contents = el('button', { type: 'button', class: 'contents-button', popovertarget: 'docs-rail' },
			icon('contents', 18), 'Contents');
		const trail = ['Docs', page?.section.title, page && at > 0 ? page.name : null].filter(Boolean);
		const crumbs = el('ol', { class: 'crumbs' },
			...trail.map((name, index) => el('li', {}, index === 0 ? el('a', { href: home }, name) : name)));
		const bar = el('div', { class: 'docs-bar' }, contents, el('nav', { 'aria-label': 'Breadcrumb' }, crumbs));

		const footerLink = (href, name, label) =>
			el('a', { href }, el('span', { class: 'glyph ' + name }, icon(name, 16)), label);
		const footer = el('footer', { class: 'docs-footer' },
			el('nav', { 'aria-label': 'End of page' }, ...[
				siteHome && footerLink(siteHome, 'back', 'Back to the digest'),
				footerLink(home, 'home', 'Docs home'),
				site && footerLink(site.source, 'source', 'Source code'),
				footerLink('#top', 'top', 'Back to top')
			].filter(Boolean)));

		document.body.id = 'top';
		document.body.prepend(header, rail, bar);
		document.body.append(footer);
		if (page) document.querySelector('main').append(pager(pages, at));
		window.drawDocsRail(rail, sections, page?.entry, docsRoot);
		// A drawer left open would sit on top of the wide layout, where the rail is always shown.
		matchMedia('(min-width: 900px)').addEventListener('change', (wide) => {
			if (wide.matches && rail.matches(':popover-open')) rail.hidePopover();
		});
	});
})();
