/** Which token ids does the reader's own tokenizer read for each text handed to it on stdin?
 *
 * The browser embeds a query with the library's `feature-extraction` pipeline, which tokenizes with
 * `{ padding: true, truncation: true }` and no length, so the cap is the tokenizer's `model_max_length`
 * that `src/lib/assist/loader.ts` sets in its config after the pipeline loads. This script loads the same
 * library from this package's own install over the same committed tokenizer files, sets the same config
 * value and tokenizes one text at a time, as a tab does. It prints ids only: it never loads the model and
 * never writes a text anywhere.
 *
 * `backend/utilities/measure_encoder_parity.py` runs it under Node and under Bun and compares both with
 * the TypeScript encoder's own ids. Texts arrive as one JSON array on stdin and never as arguments,
 * because a text is a stranger's words.
 *
 *   node frontend/scripts/tokenize-like-the-reader.mjs --max-tokens 256 < texts.json
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AutoTokenizer, env } from '@huggingface/transformers';
import { ENCODER_PATH } from '../src/lib/assist/encoder.ts';

const MODELS_DIRECTORY = resolve(dirname(fileURLToPath(import.meta.url)), '../static/assist/models');

/** A fault this file words itself. Anything else is reported by name only, because a parser's or the
 * library's message can quote the text it choked on. */
class InputFault extends Error {}

function readMaxTokens(argv) {
	const [flag, value, ...rest] = argv;
	const maxTokens = Number(value);
	if (flag !== '--max-tokens' || rest.length > 0 || !Number.isInteger(maxTokens) || maxTokens < 3) {
		throw new InputFault('usage: tokenize-like-the-reader.mjs --max-tokens <integer of at least 3>');
	}
	return maxTokens;
}

async function readTexts() {
	const chunks = [];
	for await (const chunk of process.stdin) chunks.push(chunk);
	let texts;
	try {
		texts = JSON.parse(Buffer.concat(chunks).toString('utf8'));
	} catch {
		throw new InputFault('stdin is not JSON');
	}
	if (!Array.isArray(texts) || !texts.every((text) => typeof text === 'string')) {
		throw new InputFault('stdin must be one JSON array of strings');
	}
	return texts;
}

async function main() {
	const maxTokens = readMaxTokens(process.argv.slice(2));
	const texts = await readTexts();

	// The loader's settings; nothing here may reach the network.
	env.allowRemoteModels = false;
	env.allowLocalModels = true;
	env.localModelPath = `${MODELS_DIRECTORY}/`;
	env.useFSCache = false;
	env.useBrowserCache = false;
	const tokenizer = await AutoTokenizer.from_pretrained(ENCODER_PATH, { local_files_only: true });
	tokenizer.config.model_max_length = maxTokens;

	const ids = texts.map((text) =>
		tokenizer([text], { padding: true, truncation: true }).input_ids.tolist()[0].map(Number)
	);
	const runtime = typeof Bun === 'undefined' ? `node ${process.versions.node}` : `bun ${Bun.version}`;
	process.stdout.write(
		JSON.stringify({ runtime, library_version: env.version, max_tokens: maxTokens, ids })
	);
}

main().catch((error) => {
	const said = error instanceof InputFault ? error.message : (error?.name ?? 'Error');
	process.stderr.write(`tokenize-like-the-reader failed: ${said}\n`);
	process.exitCode = 1;
});
