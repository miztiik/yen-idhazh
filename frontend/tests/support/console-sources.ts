/** Which fixed source inputs do the console boundary oracles read? */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'svelte/compiler';
import ts from 'typescript';

export const FRONTEND = fileURLToPath(new URL('../..', import.meta.url));

// Named inputs, not a walk: a new consumer must join this inventory.
export const SOURCE_INPUTS: Readonly<Record<string, readonly string[]>> = {
	'': [
		'vite.config.ts', 'svelte.config.js', 'asset-base.js', 'playwright.config.ts',
		'playwright.logic.config.ts'
	],
	src: ['app.d.ts', 'query-engine-assets.d.ts', 'service-worker.ts'],
	'src/lib': [
		'add-isolation-headers.ts', 'archive-calendar.ts', 'bands.ts', 'chart-evidence.ts', 'day-shape.ts', 'day-stamp.svelte.ts', 'feed-health.ts', 'format.ts',
		'hide-on-scroll.ts', 'links.ts', 'make-policed-worker-url.ts', 'offline.generated.ts', 'offline.ts', 'readstate.ts', 'reveal.ts', 'theme.ts', 'track-utc-day.ts'
	],
	'src/lib/assist': [
		'day.ts', 'encoder.ts', 'index.ts', 'loader.ts', 'month.ts', 'onnx-runtime.ts', 'search.ts', 'session.ts',
		'weights.ts'
	],
	'src/lib/charts': [
		'ChartCrosshair.svelte', 'day-slots.ts', 'fleet-cache.ts', 'frame.ts', 'glance.ts', 'indexed-runs.ts',
		'colour-scheme.ts', 'fleet-identity.ts', 'lock-readout-height.ts', 'machine-colour.ts', 'machine-name.ts',
		'label-context.ts', 'machine.ts', 'measured-trend.ts', 'ordered-matrix.ts', 'rank.ts', 'readout.ts', 'round-bar-top.ts', 'run-history.ts', 'run-yield.ts', 'series.ts',
		'skeleton.ts', 'sparkline.ts', 'stack-types.ts', 'targetbar.ts',
		'theme.ts', 'thermal-ramp.ts', 'viewport.ts'
	],
	'src/lib/charts/d3': [
		'axis.ts', 'clusterSquares.ts', 'CutoffBubbles.svelte', 'cutoffBubbles.ts', 'DateSeries.svelte', 'DateTileGrid.svelte', 'dateSeries.ts', 'DiagnosticGrid.svelte', 'diagnosticGrid.ts', 'Distribution.svelte', 'distribution.ts', 'drawSliceDistribution.ts',
		'empty.ts', 'EmptyState.svelte', 'eventBands.ts', 'eventThread.ts', 'Flow.svelte', 'flow.ts', 'model-rule.ts', 'motion.ts', 'ordered-colour.ts',
		'overlapTimeline.ts', 'paired.ts', 'PairedScatter.svelte', 'pairedScatter.ts',
		'PartsOfOne.svelte', 'partsOfOne.ts', 'PrecisionRecall.svelte', 'precisionRecall.ts', 'rankedList.ts',
		'RunSeries.svelte', 'runSeries.ts', 'scale.ts', 'ScoreIntervals.svelte', 'scoreIntervals.ts',
		'status-block-style.ts', 'StatusBlocks.svelte', 'statusBlocks.ts', 'TileStrip.svelte', 'tileStrip.ts',
		'TimingBubbles.svelte', 'timingBubbles.ts', 'trialGains.ts'
	],
	'src/lib/charts/flag-deviations': [
		'describe-deviation.ts', 'DeviationIcon.svelte', 'DeviationMarks.svelte', 'draw-mark.ts', 'find-deviations.ts'
	],
	'src/lib/components': [
		'ArchiveSearch.svelte', 'AskAboutStory.svelte', 'ChartMethod.svelte', 'ChartReadout.svelte', 'ChatAnswer.svelte', 'ChatComposer.svelte',
		'ChatEmptyState.svelte', 'ChatGlyph.svelte', 'ChatModelPicker.svelte', 'ChatRunLine.svelte', 'ChatSources.svelte',
		'ChatTurnActions.svelte',
		'ChoiceTiles.svelte', 'CompactChartKey.svelte',
		'ConsoleNav.svelte', 'ConsoleRouteFrame.svelte', 'ConsoleRouteSheet.svelte', 'ConsoleWindowPopover.svelte', 'DayNotice.svelte',
		'DayStamp.svelte', 'DeltaBadge.svelte',
		'DigestItem.svelte', 'DigestList.svelte', 'EmptyDay.svelte', 'FailureList.svelte', 'FailureRuleRanking.svelte',
		'FilterBar.svelte', 'FoundStories.svelte', 'HeadlineMetric.svelte', 'HorizonBeam.svelte', 'HotTopicDetail.svelte',
		'InfoPopover.svelte', 'ItemMeta.svelte',
		'ItemVisual.svelte', 'KpiCard.svelte', 'LensChips.svelte', 'ListenDock.svelte', 'ListenToList.svelte',
		'NotHere.svelte', 'Notice.svelte', 'Panel.svelte', 'PanelActions.svelte', 'PanelGroup.svelte', 'PanelQueryPopover.svelte',
		'PayloadState.svelte', 'PillBar.svelte', 'PinChip.svelte',
		'RankedList.svelte', 'ReadAloud.svelte', 'Reserved.svelte', 'RouteStatus.svelte', 'RouteTabs.svelte',
		'RunLengths.svelte', 'RunSquares.svelte', 'RunYield.svelte', 'SearchState.svelte', 'SentenceRing.svelte', 'SentenceWave.svelte',
		'SoundMeter.svelte',
		'ShapeSwitch.svelte', 'ShareMeter.svelte', 'ShareStory.svelte', 'SiteFooter.svelte', 'SiteHeader.svelte', 'SiteMenu.svelte',
		'SlidingGroove.svelte',
		'SourceLink.svelte', 'SourceMark.svelte', 'Sparkline.svelte', 'SpeedControl.svelte', 'SpeedWheel.svelte',
		'StageTimings.svelte', 'StatusChip.svelte', 'TargetBar.svelte',
		'ThemeToggle.svelte', 'ThinkleGlyph.svelte', 'ThroughputTrend.svelte', 'TimeHistogram.svelte', 'VoiceMenu.svelte', 'WayOutArrow.svelte',
		'ConsoleSources.svelte', 'WindowControl.svelte', 'WindowControlSource.svelte', 'WindowCoverage.svelte', 'explain-popover.ts'
	],
	'src/lib/components/stories': [
		'DayLine.svelte', 'Developing.svelte', 'NewsroomLine.svelte', 'StoryBoard.svelte', 'StoryCard.svelte',
		'StoryDetail.svelte', 'StoryTimeline.svelte', 'TopStories.svelte'
	],
	'src/lib/stories': [
		'describe-developing.ts', 'describe-newsroom-count.ts', 'describe-signals.ts', 'lay-out-day-line.ts', 'newsrooms.ts', 'outline-open-card.ts',
		'read-earlier-reports.ts', 'read-stories.ts', 'stack-squares.ts'
	],
	'src/lib/console': [
		'band.ts', 'chrome.ts', 'completeness.ts', 'compute-day-delta.ts', 'console-destinations.ts', 'console-style.ts', 'council-runs.ts', 'daily-figures.ts',
		'duration-cohort.ts', 'eval-instruments.ts', 'failure-rules.ts',
		'judge-canaries.ts', 'judge-cutoff-evidence.ts', 'judge-draw.ts', 'judge-metric-trends.ts', 'judge-observations.ts', 'judge-pair-evidence.ts',
		'judge-trial-read.svelte.ts', 'model-cards.ts', 'paint-slots.ts', 'project-run-day-series.ts',
		'panel-controls.ts', 'panel-read.svelte.ts', 'query-state.ts', 'rates.ts', 'recording.ts', 'RecordNotes.svelte', 'refresh-panel-queries.ts', 'route-console.ts',
		'run-square.ts', 'series-tokens.ts', 'source-notes.ts',
		'settings-moved.ts', 'span-words.ts', 'sync-day-selection.svelte.ts', 'TimeCost.svelte', 'timing-by-word-band.ts', 'track-active-section.ts', 'waiting.ts', 'window-coverage.ts', 'window-preference.ts', 'window-slot.ts'
	],
	'src/lib/console/queries': ['declared-query.ts', 'guardrails.ts', 'hardware-tabs.ts', 'judgement.ts', 'machine.ts', 'model.ts', 'operations.ts', 'pipelines.ts', 'queue-wait.ts', 'shared.ts', 'thinkle.ts', 'token-deviations.ts', 'voices.ts', 'window.ts'],
	'src/lib/console/thinkle': [
		'ThinkleChoicePanel.svelte', 'ThinkleInfluencePanel.svelte', 'ThinkleRunsPanel.svelte', 'ThinkleSpreadPanel.svelte',
		'ThinkleVerdictsPanel.svelte', 'ThinkleView.svelte', 'thinkle-influence.ts', 'thinkle-record.ts'
	],
	'src/lib/console/guardrails': [
		'CanaryChanges.svelte', 'CanaryGridPanel.svelte', 'CanaryHeadlines.svelte', 'CanaryProblemsPanel.svelte',
		'CanaryRunsPanel.svelte', 'GuardrailsObservations.svelte', 'JudgeSummaryPanel.svelte', 'OutcomeKey.svelte',
		'canary-catalogue.ts', 'canary-outcome-marks.ts', 'draw-canary-blocks.ts', 'draw-canary-grid.ts',
		'read-canary-results.ts', 'read-setting-changes.ts', 'summarize-canary-days.ts', 'summarize-judge-days.ts'
	],
	'src/lib/console/judgement': ['load-topic-records.ts', 'summarize-topic-metrics.ts', 'summarize-topic-trials.ts', 'tabs.ts'],
	'src/lib/console/pipelines': [
		'ArticleAge.svelte', 'AtAGlance.svelte', 'ChartDrawing.svelte', 'ChartTypeHistory.svelte',
		'FailureMix.svelte', 'ItemTimeSplit.svelte', 'QueueWaitDetails.svelte', 'QueueWaitHistory.svelte', 'RunHealth.svelte',
		'RunTimeline.svelte', 'ShardRates.svelte', 'SlowestArticles.svelte', 'SiteCostPerItem.svelte', 'TailTrendPanel.svelte', 'StageTimings.svelte',
		'VisualRefusals.svelte',
		'article-age.ts', 'article-clocks.ts', 'at-a-glance.ts', 'attempt-notes.ts', 'chart-drawing.ts', 'drawing-flow.ts', 'failure-mix.ts',
		'item-time-split.ts', 'query-groups.ts', 'queue-wait.ts', 'record-window.ts', 'run-health.ts', 'slowest-articles.ts',
		'run-timeline.ts', 'shard-rates.ts', 'site-cost-per-item.ts', 'stage-timings.ts', 'visual-attempts.ts', 'visual-refusals.ts'
	],
	'src/lib/console/operations': [
		'CompactionCoverage.svelte', 'GardenerActivity.svelte', 'GardenerDayReceipt.svelte', 'GardenerHorizon.svelte', 'GardenerMark.svelte',
		'LedgerRankingPanel.svelte', 'LedgerStoragePanel.svelte', 'LedgerTrendChart.svelte', 'LiveTelemetryPanel.svelte', 'OutcomeSwatch.svelte', 'PagesPublicationPanel.svelte',
		'CorpusAgeChart.svelte', 'CorpusCadencePlot.svelte', 'CorpusFlowPlot.svelte', 'CorpusHeadlines.svelte', 'CorpusRunsPanel.svelte',
		'corpus-charts.ts', 'corpus-day-ages.ts', 'corpus-day-flow.ts', 'corpus-run-rows.ts',
		'gardener-activity.ts', 'gardener-reports.ts', 'layout-gardener-attempts.ts', 'ledger-colours.ts', 'ledger-coverage.ts', 'ledger-deviations.ts', 'ledger-storage.ts', 'live-telemetry.ts', 'operation-reads.svelte.ts', 'pages-publication.ts', 'status-block-rules.ts', 'tabs.ts'
	],
	'src/lib/console/model': [
		'rows.ts', 'call-ending.ts', 'faithfulness.ts', 'summary-length.ts',
		'SummaryInputPanels.svelte', 'CompressionMeter.svelte', 'InputWordMarks.svelte',
		'summary-input-days.ts', 'article-input-cuts.ts', 'summary-input-chart.ts', 'summary-input-readout.ts',
		'model-throughput.ts', 'model-rule.ts', 'item-cost.ts', 'ItemCost.svelte', 'Query.svelte', 'Series.svelte',
		'CallCutoffs.svelte', 'CutoffDetail.svelte', 'cutoff-detail.ts', 'Cards.svelte', 'cards.ts', 'Panels.svelte', 'panels.ts', 'slice.ts', 'work.ts',
		'story-grouping.ts', 'story-cluster-tabs.ts', 'story-cluster-charts.ts', 'StoryClusters.svelte',
		'top-stories-rows.ts', 'top-stories.ts', 'TopStoriesCoverage.svelte', 'TopStoriesReasons.svelte', 'TopStoriesCuts.svelte'
	],
	'src/lib/console/voices': [
		'record.ts', 'feed-record.ts', 'source-health.ts', 'source-yield.ts', 'feeds-failed.ts', 'feed-failure-preview.ts',
		'retiring.ts', 'ranking-discount.ts', 'why-chosen.ts', 'classification.ts', 'tabs.ts',
		'article-mix.ts', 'article-mix.svelte.ts', 'slot-mix.ts', 'mix-view.svelte.ts', 'failing-feed-counts.ts', 'feed-health-mix.svelte.ts',
		'publisher-articles.ts', 'publisher-breadth.ts', 'top-publishers.ts', 'PublisherBreadthPanel.svelte',
		'SourceHealthPanel.svelte', 'FeedsFailedPanel.svelte', 'FeedTiles.svelte', 'FeedFailurePreview.svelte', 'FeedDayGrid.svelte',
		'RetiringPanel.svelte',
		'RankingDiscountPanel.svelte', 'WhyChosenPanel.svelte', 'MixPanel.svelte'
	],
	'src/lib/console/explorer': [
		'address.ts', 'answer.ts', 'AnswerTable.svelte', 'chart-roles.ts', 'column-groups.ts',
		'ColumnList.svelte', 'ColumnPicker.svelte', 'ColumnType.svelte', 'CopyAnswer.svelte',
		'days-read.ts', 'floating-list.ts', 'gaps.ts', 'HistoryList.svelte', 'keep.ts',
		'LedgerList.svelte', 'preset-span.ts', 'QueryEditor.svelte', 'QuestionStrip.svelte',
		'registry.ts', 'role-row.ts', 'RunStatus.svelte', 'shape.ts', 'ShapePanel.svelte',
		'status.ts', 'strip-fit.ts', 'type-colour.ts', 'type-family.ts', 'utc-instant.ts'
	],
	'src/lib/console/machine': [
		'CacheDistributionChart.svelte', 'CandleMarks.svelte', 'HardwarePlot.svelte',
		'LinkedModelPanels.svelte', 'MeasuredWash.svelte', 'PairedTokenPanel.svelte', 'PromptSlotPanels.svelte', 'RunnerPlacements.svelte',
		'ServingPhaseColumn.svelte', 'ServingThroughput.svelte', 'ShardRamPanel.svelte', 'TaskResourcePanel.svelte', 'TimePerUnitPanel.svelte',
		'counters.ts', 'hardware-selection.svelte.ts', 'hardware-slots.ts', 'host-types.ts',
		'machine-read-plan.ts', 'machine-reads.svelte.ts', 'model-server-cores.ts', 'process-roles.ts', 'prompt-distributions.ts', 'prompt-reuse.ts',
		'ready-work.ts', 'records.ts', 'retained-reading.ts', 'run-axis.ts', 'runner-placements.ts', 'serving-cohorts.ts', 'serving-speed.ts',
		'serving-traces.ts', 'shard-ram.ts', 'slot-window.ts', 'summary-context.ts', 'tabs.ts', 'task-resource-series.ts', 'token-deviations.ts'
	],
	'src/lib/data': [
		'ask-reader.ts', 'compact-file-writes.ts', 'compact-index.ts', 'compact-write-footer.ts', 'configured-catalog.ts', 'engine.ts', 'fetched-bytes.ts', 'host-fingerprint.ts', 'ledger-catalog.ts', 'ledger-columns.ts',
		'ledger-reach.ts', 'ledger.ts', 'live-index.ts', 'live-overlay.ts', 'page-keeper.ts', 'read-session.ts', 'site-window.ts',
		'serving-metric-columns.ts', 'slice-query.ts', 'slice-reader.ts', 'slice-shapes.ts', 'slice.ts', 'statement.ts'
	],
	'src/lib/icons': ['generated.ts', 'Icon.svelte'],
	'src/lib/payload': ['desks.ts', 'drawing.ts', 'lenses.ts', 'project.ts', 'types.ts'],
	'src/lib/server': [
		'chart-days.ts', 'canary-catalogue.ts', 'config.ts', 'ledger-disk.ts', 'ledger-rows.ts', 'model-work.ts', 'payload.ts',
		'publication.ts', 'source-retiring.ts', 'summary-input-settings.ts', 'thinkle-pages.ts', 'topic-tab.ts', 'window-day.ts'
	],
	'src/lib/visual': ['bar.ts', 'width.ts'],
	'src/routes': ['+error.svelte', '+layout.svelte', '+layout.ts', '+page.server.ts', '+page.svelte'],
	'src/routes/archive': ['+page.server.ts', '+page.svelte'],
	'src/routes/lab/thinkle': ['+page.server.ts', '+page.svelte'],
	'src/routes/console': [
		'+layout.svelte', '+layout.ts', '+page.server.ts', '+page.svelte',
		'RunHealthPanel.svelte', 'RunTimelinePanel.svelte'
	],
	'src/routes/console/data-explorer': ['+page.svelte', '+page.ts'],
	'src/routes/console/judgement': [
		'JudgeObservations.svelte', 'JudgeCanaryChart.svelte', 'JudgeCanaryDetails.svelte', 'JudgeCoverage.svelte', 'JudgeDigestDetails.svelte',
		'JudgeMetricTrend.svelte', 'JudgeScoreRanges.svelte', 'JudgeSliceChart.svelte',
		'JudgeCutoffDiagnostics.svelte', 'JudgeDrawHistogram.svelte', 'JudgeDrawIntervals.svelte', 'JudgePairEvidence.svelte', 'JudgePercentStacks.svelte',
		'JudgeVerdictHeatmaps.svelte', 'JudgeVisualTrial.svelte',
		'judge-canary-timeline.ts', 'judge-slice-chart.ts', 'judge-trial-style.ts', 'PairScoreDrift.svelte',
		'TopicClusters.svelte', 'TopicEventThread.svelte', 'TopicGlyph.svelte', 'TopicHealth.svelte', 'TopicLineage.svelte',
		'TopicMetricTable.svelte', 'TopicObservations.svelte', 'TopicQuality.svelte', 'TopicTrend.svelte', 'TopicTrials.svelte',
		'TopicWaiting.svelte'
	],
	'src/routes/console/judgement/[[tab]]': ['+page.server.ts', '+page.svelte'],
	'src/routes/console/machine/[[tab]]': ['+page.server.ts', '+page.svelte'],
	'src/routes/console/model': ['+page.server.ts', '+page.svelte'],
	'src/routes/console/operations': ['CouncilJudgeChart.svelte', 'CouncilRunsPanel.svelte'],
	'src/routes/console/operations/[[tab]]': ['+page.ts', '+page.svelte'],
	'src/routes/console/thinkle': ['+page.ts', '+page.svelte'],
	'src/routes/console/voices': ['+page.server.ts', '+page.svelte'],
	'src/routes/console/voices/classification': ['+page.server.ts', '+page.svelte'],
	'src/routes/console/voices/ranking': ['+page.server.ts', '+page.svelte'],
	'src/routes/[date]': ['+page.svelte', '+page.ts'],
	'src/routes/[date]/[vertical]': ['+page.svelte', '+page.ts'],
	'src/routes/s/[date]/[item_id]': ['+page.ts'],
	scripts: [
		'build-canary-day.ts', 'build-canary.mjs', 'build-frame-css.mjs', 'build-icons.mjs', 'build-share-pages.ts', 'build-state.ts',
		'build-worker-switch.mjs', 'bundle-gate.mjs', 'canary-inventory.mjs', 'console-palette.ts', 'stage-publication.mjs',
		'doc-test-inputs.ts', 'duckdb-addon.ts', 'payload-ceilings.mjs', 'published-ledgers.mjs',
		'query-engine-assets.ts', 'run-checks.ts', 'setup-duckdb.ts',
		'staged-publication.mjs', 'test-groups.ts', 'test-results.ts', 'test-scope.ts', 'verified-preview.ts'
	],
	'scripts/canary-day': [
		'build-canary-tree.ts', 'compose-canary-items.ts', 'declare-canary-day.ts', 'declare-canary-items.ts',
		'declare-canary-runs.ts', 'file-canary-state.ts', 'file-feed-health.ts', 'file-published-rows.ts',
		'file-scores.ts', 'file-serving-rows.ts', 'file-staged-rows.ts', 'file-story-clusters.ts', 'file-thinkle-page.ts', 'file-topic-tree.ts',
		'read-canary-settings.ts', 'run-canary-programs.ts', 'write-attack-day.ts', 'write-console-payloads.ts'
	],
	'scripts/tests': [
		'build-state.test.mjs', 'canary-inventory.test.mjs', 'duckdb-addon.test.mjs',
		'query-engine-assets.test.mjs', 'pytest-results.test.mjs', 'run-checks.test.mjs', 'test-results.test.mjs',
		'test-scope.test.mjs'
	],
	'tests/support': [
		'browser.ts', 'door-page.ts', 'check-addons.ts', 'charts-ready.ts',
		'consecutive-days.ts', 'console-sources.ts', 'console-widths.ts',
		'day-loader.ts', 'day-ready.ts', 'explorer-answer.ts', 'in-zone.ts',
		'ledger-lifecycle.ts', 'machine-record-state.ts', 'machine-rows.ts',
		'model-route.ts',
		'month-shard.ts', 'panel-gates.ts', 'panel-tab.ts', 'published-site.ts', 'published.ts',
		'range-host.ts', 'reduction-input.ts', 'server-render.ts',
		'telemetry-row.ts', 'views.ts', 'pipelines-ledgers.ts', 'pipelines-span.ts', 'retained-telemetry.ts'
	],
	'tests/fixtures/panels': ['WitnessPanel.svelte', 'DurationStack.svelte', 'LegacyReserved.svelte', 'RetainedTelemetry.svelte'],
	'tests/support/console-window': [
		'controls.ts', 'readout.ts', 'server-panels.ts', 'client-render.ts'
	],
	'tests/support/panel-drivers': ['pipelines.ts']
};

export function sourceFiles(): string[] {
	return Object.entries(SOURCE_INPUTS).flatMap(([directory, names]) =>
		names.map((name) => directory ? `${directory}/${name}` : name));
}

export function drawnSourceFiles(): string[] {
	return sourceFiles().filter((file) =>
		/^src\/(?:lib\/(?:console|charts|components)\/|routes\/console\/)/.test(file));
}

export function readSource(file: string): string {
	return readFileSync(join(FRONTEND, file), 'utf8');
}

export function scriptTree(file: string, source: string): ts.SourceFile {
	if (!file.endsWith('.svelte')) return ts.createSourceFile(join(FRONTEND, file), source, ts.ScriptTarget.Latest, true);
	const root = parse(source, { modern: true });
	const scripts = [root.module, root.instance].flatMap((script) =>
		script == null ? [] : [source.slice(source.indexOf('>', script.start) + 1,
			source.lastIndexOf('</script', script.end))]);
	return ts.createSourceFile(join(FRONTEND, file), scripts.join('\n'), ts.ScriptTarget.Latest, true);
}

export function resolveSource(module: string, tree: ts.SourceFile): ts.SourceFile | null {
	const resolved = ts.resolveModuleName(module, tree.fileName, {
		moduleResolution: ts.ModuleResolutionKind.Bundler, baseUrl: FRONTEND,
		paths: { '$lib/*': ['src/lib/*'] }
	}, ts.sys).resolvedModule;
	return resolved ? ts.createSourceFile(resolved.resolvedFileName,
		readFileSync(resolved.resolvedFileName, 'utf8'), ts.ScriptTarget.Latest, true) : null;
}
