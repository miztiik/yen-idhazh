import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENCODER_DIMENSIONS, ENCODER_DIRECTORY, ENCODER_ID, ENCODER_VERSION } from '../src/lib/assist/encoder';
import type { MonthIndex } from '../src/lib/assist/month';
import { searchable } from '../src/lib/assist/search';
import { monthShard } from './support/month-shard';

/**
 * The guard that decides whether a month may be searched at all, and the config that names the encoder.
 *
 * Both directions are tested. Refusing a foreign shard is the point of the
 * guard. Accepting a shard this build wrote is what stops the guard from
 * switching search off for the whole archive - a failure that is total, silent,
 * and invisible to a type check, because a stricter guard compiles exactly as
 * well as a correct one.
 *
 * The shard is generated (`support/month-shard.ts`), never read from the
 * committed archive. Whether the offsets fit the vector file is held on the
 * writer's side.
 */

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENCODER_FILES = [
	'config.json', 'onnx/model_quantized.onnx', 'special_tokens_map.json', 'tokenizer.json', 'tokenizer_config.json'
];

test('the committed config names the encoder this build ships, byte for byte', () => {
	const { assist, classification_encoding: encoding } = JSON.parse(readFileSync(join(REPO, 'config', 'idhazh.json'), 'utf8'));
	const directory = `frontend/static/assist/models/${ENCODER_ID}/${ENCODER_DIRECTORY}`;
	expect(encoding.asset_directory).toBe(directory);
	// The pipeline stamps each month's vectors with these, and the browser searches only a month that matches its own.
	expect([encoding.model_id, encoding.dimensions]).toEqual([ENCODER_ID, ENCODER_DIMENSIONS]);
	expect(assist.model_revision).toBe(ENCODER_VERSION);
	expect(Object.keys(assist.model_digests).sort()).toEqual(ENCODER_FILES);
	// The browser checks a fetch from the second origin against these, and the runner loads the same files.
	for (const digests of [assist.model_digests, encoding.model_digests] as Record<string, string>[]) {
		for (const [file, digest] of Object.entries(digests)) {
			expect(createHash('sha256').update(readFileSync(join(REPO, directory, file))).digest('hex'), file).toBe(digest);
		}
	}
	// loader.ts imports SvelteKit's `$app/paths`, so its token cap is read from the source text.
	const loader = readFileSync(join(REPO, 'frontend', 'src', 'lib', 'assist', 'loader.ts'), 'utf8');
	expect(Number(loader.match(/^export const MAX_TOKENS = (\d+);$/m)?.[1])).toBe(assist.max_tokens);
});

test('a shard from another encoder of the same shape is refused', () => {
	const { index } = monthShard('2026-08', 1, 1);

	// The shard this build wrote passes, so the only difference below is the identifier.
	expect(searchable(index, ENCODER_DIMENSIONS)).toBe(true);

	const foreign: MonthIndex = { ...index, model_id: 'some-other-int8-encoder' };

	// Identical in every way the width-and-dtype check could see: same width,
	// same dtype, same offsets. It would decode perfectly and rank nonsense.
	expect(foreign.dimensions).toBe(index.dimensions);
	expect(foreign.dtype).toBe('int8');
	expect(foreign.model_id).not.toBe(ENCODER_ID);

	expect(searchable(foreign, ENCODER_DIMENSIONS)).toBe(false);
});
