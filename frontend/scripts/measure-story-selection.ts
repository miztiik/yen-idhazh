/**
 * How many labelled answers do meaning alone, headline words alone and both fused put in a model's slots?
 *
 * From `frontend/`, after `npm ci` here and `bun install --cwd ../packages/curious-chat`:
 *
 *   bun scripts/measure-story-selection.ts
 *
 * It ranks by meaning with the site's own search code and embeds each labelled query with the
 * committed encoder, so run it where a model may run. It reads the months the labelled answers fall
 * in, each by name. Recall is `found / min(relevant, k)`, as `docs/concepts/search-quality.md` counts it.
 */
import { readFile } from 'node:fs/promises';
import { arch, cpus, platform, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { env, pipeline } from '@huggingface/transformers';
import { ChatConfigSchema } from '../../packages/curious-chat/src/declare-chat-config.ts';
import { planStories, selectStories } from '../../packages/curious-chat/src/select-stories.ts';
import { ENCODER_GRAPH_LEVEL, ENCODER_PATH } from '../src/lib/assist/encoder.ts';
import { rank, type SearchableMonth } from '../src/lib/assist/search.ts';

interface Story {
	date: string;
	item_id: string;
}
interface LabelledQuery {
	id: string;
	query: string;
	relevant: Story[];
}

const SLOTS = [3, 6];
const ARMS = ['meaning', 'headline words', 'fused', 'as configured'] as const;
const root = new URL('../../', import.meta.url);
const readJson = async (path: string) => JSON.parse(await readFile(new URL(path, root), 'utf8'));
const keyOf = (story: Story) => `${story.date}/${story.item_id}`;
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const standardError = (values: number[]) => {
	const average = mean(values);
	return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1) / values.length);
};

const { browser: settings } = ChatConfigSchema.parse(await readJson('config/curious-chat/settings.json'));
const { assist } = await readJson('config/idhazh.json');
const { queries }: { queries: LabelledQuery[] } = await readJson('tests/fixtures/search/retrieval-queries.json');

const months = [...new Set(queries.flatMap((query) => query.relevant.map((story) => story.date.slice(0, 7))))].sort();
const loaded: SearchableMonth[] = [];
for (const month of months) {
	const index = await readJson(`frontend/public/assist/index/${month}.json`);
	const bytes = await readFile(new URL(`frontend/public/assist/index/${month}.bin`, root));
	loaded.push({ index, vectors: new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) });
}
const entries = loaded.flatMap((month) => month.index.entries);

// One window over every day of those months, so no labelled answer falls outside it.
const first = Date.parse(`${months[0]}-01T00:00:00Z`);
const [lastYear, lastMonth] = months.at(-1)!.split('-').map(Number);
const last = Date.UTC(lastYear!, lastMonth!, 0);
const days = (last - first) / 86_400_000 + 1;
const measured = { ...settings, window_days: days, max_window_days: Math.max(days, settings.max_window_days) };
const today = new Date(last).toISOString().slice(0, 10);

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.useFSCache = false;
env.useBrowserCache = false;
env.localModelPath = fileURLToPath(new URL('../static/assist/models/', import.meta.url));
const extract = await pipeline('feature-extraction', ENCODER_PATH, {
	dtype: 'q8',
	session_options: { graphOptimizationLevel: ENCODER_GRAPH_LEVEL }
});
const embed = async (text: string): Promise<number[]> => {
	// A tab cuts a query at assist.max_tokens. Transformers.js 4 will not let a caller set that cap, so a
	// longer query fails here rather than being read further than a tab would read it.
	if (extract.tokenizer.encode(text).length > assist.max_tokens) throw new Error('A query is longer than the cap.');
	return (await extract(text, { pooling: 'mean', normalize: true })).tolist()[0];
};

const recall = new Map(SLOTS.map((slots) => [slots, ARMS.map((): number[] => [])]));
const otherKinds: string[] = [];
const moved: string[] = [];
for (const query of queries) {
	const plan = planStories(query.query, { earlier: null, today, settings: measured });
	if (plan.kind !== 'question') otherKinds.push(`${query.id} (${plan.kind})`);
	const meaning: ReturnType<typeof rank>[] = [];
	for (const text of plan.queries) {
		meaning.push(rank(loaded, await embed(text), { minScore: settings.retrieve.similarity_floor, range: plan.window! }));
	}
	const relevant = new Set(query.relevant.map(keyOf));
	for (const slots of SLOTS) {
		const pick = (ranked: typeof meaning, headline_words = settings.headline_words) =>
			selectStories(plan, { meaning: ranked, entries, days: [] }, { limit: slots, settings: { ...settings, headline_words } })
				.stories;
		const picks = [(meaning[0] ?? []).slice(0, slots).map((hit) => hit.entry), pick([]), pick(meaning, 'fuse'), pick(meaning)];
		const scores = picks.map(
			(stories) => stories.filter((story) => relevant.has(keyOf(story))).length / Math.min(relevant.size, slots)
		);
		scores.forEach((score, arm) => recall.get(slots)![arm]!.push(score));
		if (slots === 6 && scores[2] !== scores[0]) {
			moved.push(`${query.id}: ${scores[0]!.toFixed(2)} -> ${scores[2]!.toFixed(2)}`);
		}
	}
}

const vectors = entries.filter((entry) => entry.vector !== null).length;
console.log(`Story selection over ${months.join(', ')}: ${queries.length} labelled queries, ${entries.length} headlines, ${vectors} with a vector.`);
console.log(`Similarity floor ${settings.retrieve.similarity_floor}, fusion_k ${settings.fusion_k}, configured headline_words ${settings.headline_words}.`);
console.log(`Machine: ${cpus()[0]?.model.trim()} x ${cpus().length}, ${Math.round(totalmem() / 2 ** 30)} GiB, ${platform()} ${arch()}; bun ${process.versions.bun}; transformers.js ${env.version}.`);
if (otherKinds.length > 0) console.log(`Not read as a question: ${otherKinds.join(', ')}.`);
console.log(`\n| slots | ${ARMS.join(' | ')} | fused minus meaning | fused better / same / worse |`);
console.log(`| --- |${' --- |'.repeat(ARMS.length + 2)}`);
for (const slots of SLOTS) {
	const arms = recall.get(slots)!;
	const differences = arms[2]!.map((value, index) => value - arms[0]![index]!);
	const cells = arms.map((values) => `${mean(values).toFixed(3)} +/- ${standardError(values).toFixed(3)}`);
	const counts = [1, 0, -1].map((sign) => differences.filter((value) => Math.sign(value) === sign).length);
	console.log(
		`| ${slots} | ${cells.join(' | ')} | ${mean(differences).toFixed(3)} +/- ${standardError(differences).toFixed(3)} | ${counts.join(' / ')} |`
	);
}
console.log(`\nQueries whose recall at 6 moved, meaning -> fused:\n${moved.join('\n')}`);
