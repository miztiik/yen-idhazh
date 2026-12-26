#!/usr/bin/env node
/** Where do the search's WebAssembly files come from?
 *
 * Copies them from the `onnxruntime-web` that the installed Transformers.js depends
 * on into `static/`, so the site serves the runtime its library was built against.
 * The copies are generated and never committed.
 */
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ONNX_RUNTIME_DIRECTORY, ONNX_RUNTIME_FILES } from '../src/lib/assist/onnx-runtime.ts';

const FRONTEND = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fromFrontend = createRequire(join(FRONTEND, 'package.json'));
const fromLibrary = createRequire(fromFrontend.resolve('@huggingface/transformers'));
const target = join(FRONTEND, 'static', ONNX_RUNTIME_DIRECTORY);

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const name of Object.values(ONNX_RUNTIME_FILES)) {
	copyFileSync(fromLibrary.resolve(`onnxruntime-web/${name}`), join(target, name));
}
console.log(`onnx runtime: staged ${Object.values(ONNX_RUNTIME_FILES).join(' and ')}`);
