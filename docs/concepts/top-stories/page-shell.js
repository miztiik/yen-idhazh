// Which header, navigation and theme do the explainer pages share?
(function () {
	'use strict';
	const PAGES = [
		['index.html', 'Overview'],
		['score-a-story.html', 'Score a story'],
		['rank-a-day.html', 'Rank a day'],
		['count-newsrooms.html', 'Count newsrooms']
	];
	const KEY = 'top-stories-theme';
	const root = document.documentElement;

	// Some browsers refuse storage on a file opened from disk; the page then follows the system theme.
	const store = {
		read() {
			try {
				return localStorage.getItem(KEY);
			} catch {
				return null;
			}
		},
		write(value) {
			try {
				localStorage.setItem(KEY, value);
			} catch {
				/* The choice lasts for this page only. */
			}
		}
	};
	const saved = store.read();
	if (saved) root.dataset.theme = saved;

	const current = () =>
		root.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');

	document.addEventListener('DOMContentLoaded', () => {
		const here = location.pathname.split('/').pop() || 'index.html';
		const header = document.createElement('header');
		header.className = 'site';
		header.innerHTML =
			'<a class="brand" href="index.html">Top stories, explained</a><nav aria-label="Pages"></nav>' +
			'<a class="ref" href="../../architecture/publishing/how-top-stories-are-scored.md">Reference</a>' +
			'<button type="button" class="pill theme"></button>';
		const nav = header.querySelector('nav');
		for (const [file, label] of PAGES) {
			const link = document.createElement('a');
			link.href = file;
			link.textContent = label;
			if (file === here) link.setAttribute('aria-current', 'page');
			nav.append(link);
		}
		const toggle = header.querySelector('.theme');
		const label = () => (toggle.textContent = current() === 'dark' ? 'Light theme' : 'Dark theme');
		label();
		toggle.addEventListener('click', () => {
			root.dataset.theme = current() === 'dark' ? 'light' : 'dark';
			store.write(root.dataset.theme);
			label();
		});
		document.body.prepend(header);
	});
})();
