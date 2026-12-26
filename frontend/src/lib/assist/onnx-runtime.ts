/** Which ONNX Runtime files does on-device search load?
 *
 * The plain WebAssembly build. Search runs on the CPU (`device: 'wasm'`), and the
 * build Transformers.js would ask for by itself also carries WebGPU, at nearly
 * twice the size. `scripts/stage-onnx-runtime.ts` copies these files out of the
 * installed `onnxruntime-web` before a build, and `loader.ts` points the library
 * at them. `loader.ts` imports this module only when a search starts, which keeps
 * these names off the first-load path that `scripts/bundle-gate.mjs` reads.
 */
export const ONNX_RUNTIME_DIRECTORY = 'assist/wasm';

export const ONNX_RUNTIME_FILES = {
	mjs: 'ort-wasm-simd-threaded.mjs',
	wasm: 'ort-wasm-simd-threaded.wasm'
} as const;
