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
		section('Planner', 0, [
			['concepts/planner/index.html', 'Overview'],
			['concepts/planner/trace-an-article.html', 'Trace an article'],
			['concepts/planner/score-an-article.html', 'Score an article'],
			['concepts/planner/carry-into-run-2.html', 'Run 1 to run 2'],
			['concepts/planner/read-a-run.html', 'Read a real run'],
			['concepts/planner/where-a-path-stops.html', 'Where a path stops']
		]),
		section('Summaries', 7, [
			['concepts/summaries/index.html', 'Overview'],
			['concepts/summaries/write-a-summary.html', 'How it is written'],
			['concepts/summaries/check-a-summary.html', 'How it is checked'],
			['concepts/summaries/draw-a-chart.html', 'When a chart appears'],
			['concepts/summaries/when-a-step-fails.html', 'When a step fails']
		]),
		section('Top stories', 4, [
			['concepts/top-stories/index.html', 'Overview'],
			['concepts/top-stories/score-a-story.html', 'Score a story'],
			['concepts/top-stories/rank-a-day.html', 'Rank a day'],
			['concepts/top-stories/count-newsrooms.html', 'Count newsrooms']
		]),
		section('Topics', 1, [
			['concepts/topics/index.html', 'Overview'],
			['concepts/topics/join-an-event.html', 'Join an event'],
			['concepts/topics/fade-and-return.html', 'Fade and return'],
			['concepts/topics/form-and-name-topics.html', 'Form and name topics'],
			['concepts/topics/write-summaries.html', 'Write summaries'],
			['concepts/topics/pick-hot-topics.html', 'Mark hot topics'],
			['concepts/topics/check-the-grouping.html', 'Check the grouping']
		]),
		section('Kurious', 6, [
			['concepts/curious-chat/index.html', 'Overview'],
			['concepts/curious-chat/read-a-question.html', 'Read a question'],
			['concepts/curious-chat/find-stories.html', 'Find stories'],
			['concepts/curious-chat/write-and-check.html', 'Write and check'],
			['concepts/curious-chat/models.html', 'Models'],
			['concepts/curious-chat/what-is-kept.html', 'What is kept']
		]),
		section('Thinkle', 2, [['concepts/thinkle/index.html', 'Overview']])
	]);
})(globalThis);
