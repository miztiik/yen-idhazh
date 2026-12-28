/** Which topic-tree measures, setting trials and committed view does the fixture hold? */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { TOPIC_METRICS_ROW_VERSION } from '../../../packages/common-contracts/src/schemas/topic-metrics-row.schema';
import {
	TOPIC_TREE_VIEW_PATH, TOPIC_TREE_VIEW_VERSION, TopicTreeViewSchema, type EventViewState
} from '../../../packages/common-contracts/src/schemas/topic-tree-view.schema';
import { TREE_SETTING_TRIALS_ROW_VERSION } from '../../../packages/common-contracts/src/schemas/tree-setting-trials-row.schema';
import { DATE, daysAfter, fixtureWriter, sha256Hex } from './declare-canary-day';
import { readRepoJson } from './read-canary-settings';
import type { LedgerName, LedgerWrite } from './run-canary-programs';

const SETTINGS = sha256Hex('canary grouping settings');

interface Registry {
	metrics: { id: string; level: string; version: string }[];
}

/** Each measure as [days before the fixture day, numerator, denominator], with its interval where one is drawn. */
const MEASURES: Record<string, readonly (readonly [number, number, number, number?, number?])[]> = {
	events_across_topics: [[0, 0, 14]],
	events_partly_unplaced: [[0, 0, 14]],
	cluster_b_cubed_f05: [[6, 0.78, 1], [4, 0.8, 1], [2, 0.82, 1], [1, 0.83, 1], [0, 0.85, 1, 0.81, 0.89]],
	cluster_b_cubed_recall: [[6, 0.71, 1], [2, 0.73, 1], [0, 0.74, 1]],
	cluster_size_max: [[6, 9, 1], [2, 8, 1], [0, 11, 1]],
	cluster_singletons: [[6, 61, 100], [2, 58, 100], [0, 57, 100]],
	event_b_cubed_f1: [[6, 0.62, 1], [4, 0.66, 1], [2, 0.67, 1], [1, 0.68, 1], [0, 0.71, 1, 0.66, 0.76]],
	event_ceaf_e_f1: [[6, 0.55, 1], [2, 0.57, 1], [0, 0.6, 1]],
	digest_pass_rate: [[2, 41, 46], [0, 38, 47]],
	events_emerging: [[1, 3, 14], [0, 2, 14]],
	events_recovered: [[2, 1, 1], [0, 2, 1]],
	events_retired: [[2, 3, 1], [0, 1, 1]],
	topics: [[6, 11, 1], [2, 12, 1], [0, 12, 1]],
	outlier_share: [[6, 22, 100], [2, 27, 100], [0, 36, 100]],
	topic_intruder_accuracy: [[6, 5, 12], [4, 6, 12], [2, 7, 12], [1, 6, 12], [0, 8, 12, 0.39, 0.86]],
	topic_id_retention: [[2, 10, 11], [0, 11, 12]],
	judge_planted_caught: [[6, 8, 8], [4, 8, 8], [2, 7, 8], [1, 8, 8], [0, 8, 8]],
	judge_same_answer: [[2, 45, 48], [0, 47, 48]]
};

const trial = (name: string) => `0199f000-0000-7000-8000-${name}`;

/** One accepted, one not shown, one still waiting for the judge and one rolled back. */
const TRIALS = [
	{ day: 6, id: '000000000004', level: 'event', setting: { tree: { event_join: { founder_floor: 0.82 } } },
		gain: [-0.03, -0.05, -0.01], status: 'rolled_back', reason: 'the held-out joins fell below the floor' },
	{ day: 4, id: '000000000001', level: 'event', setting: { tree: { event_join: { founder_floor: 0.77 } } },
		gain: [0.031, 0.012, 0.049], status: 'active', reason: 'the whole interval is above no change' },
	{ day: 2, id: '000000000002', level: 'topic', setting: { topics: { hdbscan: { min_cluster_size: 20 } } },
		gain: [0.004, -0.02, 0.03], status: 'held', reason: 'the interval crosses no change' },
	{ day: 0, id: '000000000003', level: 'story_cluster', setting: { cluster: { join_floor: 0.9 } },
		gain: null, status: 'tried', reason: 'its cases wait for the judge' }
] as const;

export function topicLedgerRows(): LedgerWrite[] {
	const registry = readRepoJson('config/topic-metrics.json') as Registry;
	const writes = new Map<string, { ledger: LedgerName; covers: string; rows: object[] }>();
	const file = (ledger: LedgerName, day: string, row: object) => {
		const key = `${ledger}/${day}`;
		const held = writes.get(key) ?? { ledger, covers: day, rows: [] };
		held.rows.push(row);
		writes.set(key, held);
	};

	for (const [id, days] of Object.entries(MEASURES)) {
		const metric = registry.metrics.find((one) => one.id === id);
		if (metric === undefined) throw new Error(`config/topic-metrics.json declares no ${id}`);
		for (const [back, numerator, denominator, low = null, high = null] of days) {
			const day = daysAfter(DATE, -back);
			file('topic-metrics', day, {
				version: TOPIC_METRICS_ROW_VERSION, date: day, run_id: `${day}-1`, metric_id: id,
				metric_version: metric.version, level: metric.level, population: 'live', numerator, denominator,
				interval_low: low, interval_high: high, setting_digest: SETTINGS,
				judge_fingerprint: metric.level === 'judge' || id.includes('b_cubed') || id.includes('intruder')
					? 'canary-judge' : null
			});
		}
	}
	for (const one of TRIALS) {
		const day = daysAfter(DATE, -one.day);
		file('tree-setting-trials', day, {
			version: TREE_SETTING_TRIALS_ROW_VERSION, date: day, run_id: `${day}-1`, trial_id: trial(one.id),
			level: one.level, setting: JSON.stringify(one.setting), setting_digest: sha256Hex(JSON.stringify(one.setting)),
			gain: one.gain?.[0] ?? null, gain_low: one.gain?.[1] ?? null, gain_high: one.gain?.[2] ?? null,
			status: one.status, reason: one.reason
		});
	}
	return [...writes.values()].map((write) => ({ ...write, writer: fixtureWriter(`${write.covers}-1`) }));
}

const VIEW_DAYS = 30;
const days = Array.from({ length: VIEW_DAYS }, (_, at) => daysAfter(DATE, at - VIEW_DAYS + 1));

/** Activity from `first` on: each day adds that day's reports to what survived the day before. */
function activity(reports: Record<number, number>, halfLife = 3, last = 0): (number | null)[] {
	const began = Math.max(...Object.keys(reports).map(Number));
	let held = 0;
	return days.map((_, at) => {
		const back = VIEW_DAYS - 1 - at;
		if (back > began || back < last) return null;
		held = held * 0.5 ** (1 / halfLife) + (reports[back] ?? 0);
		return Number(held.toFixed(3));
	});
}

const states = (changes: readonly (readonly [number, EventViewState])[]) =>
	changes.map(([back, state]) => ({ from: daysAfter(DATE, -back), state }));

const at = (back: number, hour: string) => `${daysAfter(DATE, -back)}T${hour}:00:00.000Z`;

const cluster = (id: string, name: string, back: number, reports: number, event: string, eventName: string) => ({
	cluster_id: id, name, at: at(back, '06'), last_at: at(Math.max(0, back - 1), '18'), reports, event_id: event,
	event_name: eventName
});

const EVENTS = [
	{
		event_id: 'ev-grid', topic_id: 'tp-grid', name: 'Grid storage tender', state: 'active' as const,
		half_life_days: 3, reports: 9, activity: activity({ 12: 2, 8: 3, 3: 2, 0: 2 }),
		states: states([[12, 'emerging'], [8, 'active']]),
		five_w1h: [
			{ ask: 'who' as const, text: 'National grid operator' },
			{ ask: 'what' as const, text: 'open (The Hindu); not open (Daily)' },
			{ ask: 'whom' as const, text: 'unknown' },
			{ ask: 'where' as const, text: 'Coastal substations' },
			{ ask: 'when' as const, text: `${daysAfter(DATE, -12)} (The Hindu); ${daysAfter(DATE, -11)} (Daily)` },
			{ ask: 'why' as const, text: 'To cover the evening peak after two coal units retire' },
			{ ask: 'how' as const, text: 'unknown' }
		],
		clusters: [
			cluster('sc-grid-1', 'Grid operator opens battery tender', 12, 2, 'ev-grid', 'Grid storage tender'),
			cluster('sc-grid-2', 'Bidders line up for storage sites', 8, 3, 'ev-grid', 'Grid storage tender'),
			cluster('sc-recycle-1', 'Recycling rule for grid cells drafted', 4, 3, 'ev-recycle', 'Battery recycling law'),
			cluster('sc-grid-3', 'Tender terms revised', 3, 2, 'ev-grid', 'Grid storage tender'),
			cluster('sc-grid-4', 'First shortlist named', 0, 2, 'ev-grid', 'Grid storage tender')
		],
		clusters_left_out: 0,
		links: [
			{ kind: 'follows' as const, source_id: 'sc-grid-2', target_id: 'sc-grid-1', weight: 0.82, weight_version: 'relation-canary00000' },
			{ kind: 'follows' as const, source_id: 'sc-grid-3', target_id: 'sc-grid-2', weight: 0.64, weight_version: 'relation-canary00000' },
			{ kind: 'follows' as const, source_id: 'sc-grid-4', target_id: 'sc-grid-3', weight: 0.9, weight_version: 'relation-canary00000' },
			{ kind: 'related' as const, source_id: 'sc-grid-3', target_id: 'sc-recycle-1', weight: 0.41, weight_version: 'relation-canary00000' }
		]
	},
	{
		event_id: 'ev-recycle', topic_id: 'tp-grid', also_in: { id: 'tp-circular', name: 'Circular economy rules' },
		name: 'Battery recycling law', state: 'active' as const,
		half_life_days: 4, reports: 4, activity: activity({ 6: 1, 4: 2, 1: 1 }, 4), states: states([[6, 'active']]),
		five_w1h: [], clusters: [
			cluster('sc-recycle-1', 'Recycling rule for grid cells drafted', 4, 3, 'ev-recycle', 'Battery recycling law'),
			cluster('sc-recycle-2', 'Makers ask for a longer phase-in', 1, 1, 'ev-recycle', 'Battery recycling law')
		], clusters_left_out: 0, links: []
	},
	{
		event_id: 'ev-chips', topic_id: 'tp-chips', name: 'Chip export rules', state: 'emerging' as const,
		half_life_days: 2, reports: 3, activity: activity({ 2: 1, 0: 2 }, 2), states: states([[2, 'emerging']]),
		five_w1h: [], clusters: [cluster('sc-chips-1', 'New export licences for chip tools', 2, 3, 'ev-chips', 'Chip export rules')],
		clusters_left_out: 0, links: []
	},
	{
		event_id: 'ev-fab', topic_id: 'tp-chips', name: 'Fabrication plant subsidy', state: 'fading' as const,
		half_life_days: 3, reports: 5, activity: activity({ 20: 2, 17: 2, 14: 1 }),
		states: states([[20, 'emerging'], [17, 'active'], [7, 'fading']]),
		five_w1h: [], clusters: [cluster('sc-fab-1', 'Subsidy for a new plant agreed', 17, 5, 'ev-fab', 'Fabrication plant subsidy')],
		clusters_left_out: 0, links: []
	},
	{
		event_id: 'ev-port', topic_id: null, name: 'Port workers strike', state: 'dormant' as const,
		half_life_days: 2, reports: 4, activity: activity({ 28: 2, 25: 2 }, 2),
		states: states([[28, 'emerging'], [25, 'active'], [18, 'fading'], [11, 'dormant']]),
		five_w1h: [], clusters: [cluster('sc-port-1', 'Dockers walk out', 28, 4, 'ev-port', 'Port workers strike')],
		clusters_left_out: 0, links: []
	},
	{
		event_id: 'ev-tariff', topic_id: 'tp-chips', name: 'Chip tariff talks', state: 'dormant' as const,
		half_life_days: 2, reports: 2, activity: activity({ 9: 1, 7: 1 }, 2, 5), states: states([[9, 'active']]),
		five_w1h: [], clusters: [cluster('sc-tariff-1', 'Tariff talks open', 9, 2, 'ev-tariff', 'Chip tariff talks')],
		clusters_left_out: 0, links: []
	}
];

function topicActivity(topic: string | null): number[] {
	return days.map((_, day) => Number(EVENTS.filter((event) => event.topic_id === topic)
		.reduce((sum, event) => sum + (event.activity[day] ?? 0), 0).toFixed(3)));
}

const report = (id: string, hour: string, source: string, title: string, mark: 'agreed' | 'intruder' | 'missing' | 'unjudged') =>
	({ story_id: id, at: at(0, hour), source, title, mark });

const VIEW = {
	version: TOPIC_TREE_VIEW_VERSION,
	generated_at: `${DATE}T23:40:00.000Z`,
	run_id: `${DATE}-1`,
	days,
	relation_version: 'relation-canary00000',
	topics: [
		{ topic_id: 'tp-grid', name: 'Grid batteries', activity: topicActivity('tp-grid'), events: 2 },
		// Merged into Grid batteries: its own line runs up to the day it joined.
		{ topic_id: 'tp-storage', name: 'Energy storage', activity: activity({ 24: 2, 18: 1 }, 3, 12), events: 0 },
		{ topic_id: 'tp-chips', name: 'Semiconductor policy', activity: topicActivity('tp-chips'), events: 3 },
		{ topic_id: null, name: 'No topic yet', activity: topicActivity(null), events: 1 }
	],
	events: EVENTS,
	changes: [
		{
			change_id: 'ch-topics', op: 'merge' as const, level: 'topic' as const, day: daysAfter(DATE, -12),
			from: [{ id: 'tp-storage', name: 'Energy storage' }], into: [{ id: 'tp-grid', name: 'Grid batteries' }],
			reason: 'each was the other\'s nearest topic and they shared their heaviest names'
		},
		{
			change_id: 'ch-split', op: 'split' as const, level: 'event' as const, day: daysAfter(DATE, -6),
			from: [{ id: 'ev-grid', name: 'Grid storage tender' }], into: [{ id: 'ev-recycle', name: 'Battery recycling law' }],
			reason: 'two groups in it no longer share a subject'
		},
		{
			change_id: 'ch-merge', op: 'merge' as const, level: 'event' as const, day: daysAfter(DATE, -5),
			from: [{ id: 'ev-tariff', name: 'Chip tariff talks' }], into: [{ id: 'ev-fab', name: 'Fabrication plant subsidy' }],
			reason: 'their two founding reports tell one occurrence'
		}
	],
	cluster_days: [
		{
			date: daysAfter(DATE, -1), clusters: [{
				cluster_id: 'sc-recycle-2', name: 'Makers ask for a longer phase-in',
				reports: [
					report('st-7', '05', 'Canary Wire', 'Cell makers ask for more time', 'unjudged'),
					report('st-8', '07', 'Canary Press', 'Industry wants a later start date', 'unjudged')
				], reports_left_out: 0
			}], clusters_left_out: 0, missed_groups: [], stood_alone: 5
		},
		{
			date: DATE,
			clusters: [
				{
					cluster_id: 'sc-grid-4', name: 'First shortlist named', reports: [
						report('st-1', '06', 'Canary Wire', 'Six bidders reach the storage shortlist', 'agreed'),
						report('st-2', '08', 'Canary Energy', 'Grid operator names shortlist', 'agreed'),
						report('st-3', '09', 'Canary Press', 'Coal unit maintenance extended', 'intruder'),
						report('st-4', '11', 'Canary Ledger', 'Shortlisted storage firms revealed', 'missing')
					], reports_left_out: 0
				},
				{
					cluster_id: 'sc-chips-2', name: 'Licence queue grows', reports: [
						report('st-5', '10', 'Canary Wire', 'Exporters wait on chip tool licences', 'unjudged'),
						report('st-6', '12', 'Canary Press', 'Licence backlog at the ministry', 'unjudged'),
						report('st-9', '13', 'Canary Energy', 'Toolmakers report delays', 'unjudged')
					], reports_left_out: 0
				}
			],
			clusters_left_out: 1,
			missed_groups: [[
				report('st-10', '07', 'Canary Wire', 'Port reopens after strike', 'missing'),
				report('st-11', '09', 'Canary Press', 'Dockers return to work', 'missing')
			]],
			stood_alone: 7
		}
	]
};

/** The committed view the site copy stages for the console, under the fixture's state tree. */
export function writeTopicTreeView(state: string): void {
	const path = join(state, ...TOPIC_TREE_VIEW_PATH.split('/').slice(1));
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, JSON.stringify(TopicTreeViewSchema.parse(VIEW)));
}
