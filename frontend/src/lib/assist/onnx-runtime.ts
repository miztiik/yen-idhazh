/** Which ONNX Runtime files do on-device search and the chat models load?
 *
 * Search takes the plain WebAssembly build: it runs on the CPU (`device: 'wasm'`), and the
 * build Transformers.js would ask for by itself also carries WebGPU, at nearly
 * twice the size. `scripts/stage-onnx-runtime.ts` copies these files out of the
 * installed `onnxruntime-web` before a build, and `loader.ts` points the library
 * at them. `loader.ts` imports this module only when a search starts, which keeps
 * these names off the first-load path that `scripts/bundle-gate.mjs` reads.
 *
 * A chat model on a GPU takes the asyncify build, which the chat worker imports from the
 * installed package (`vite.config.ts`); one on the CPU takes the plain files above.
 */
export const ONNX_RUNTIME_DIRECTORY = 'assist/wasm';

export const ONNX_RUNTIME_FILES = {
	mjs: 'ort-wasm-simd-threaded.mjs',
	wasm: 'ort-wasm-simd-threaded.wasm'
} as const;

export const ONNX_RUNTIME_GPU_FILES = {
	mjs: 'ort-wasm-simd-threaded.asyncify.mjs',
	wasm: 'ort-wasm-simd-threaded.asyncify.wasm'
} as const;
