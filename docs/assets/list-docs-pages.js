// Which pages make up the HTML docs, and in what order? Paths are relative to docs/.
// The rail, the breadcrumbs and the previous/next links all read this list.
(function (root) {
	'use strict';
	const section = (title, tone, pages) =>
		Object.freeze({
			title,
			tone,
			pages: Object.freeze(pages.map(([path, name]) => Object.freeze({ path, name })))
		});

	root.docsSections = Object.freeze([
		section('', 0, [['index.html', 'Docs home']]),
		section('Top stories', 4, [
			['concepts/top-stories/index.html', 'Overview'],
			['concepts/top-stories/score-a-story.html', 'Score a story'],
			['concepts/top-stories/rank-a-day.html', 'Rank a day'],
			['concepts/top-stories/count-newsrooms.html', 'Count newsrooms']
		]),
		section('Kurious', 6, [
			['concepts/curious-chat/index.html', 'Overview'],
			['concepts/curious-chat/read-a-question.html', 'Read a question'],
			['concepts/curious-chat/find-stories.html', 'Find stories'],
			['concepts/curious-chat/write-and-check.html', 'Write and check'],
			['concepts/curious-chat/models.html', 'Models'],
			['concepts/curious-chat/what-is-kept.html', 'What is kept']
		])
	]);
})(globalThis);
