/** Does this browser already hold a model's weights, so loading it downloads no large file? */
import type { LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';

export async function holdsModel(
	step: Pick<LadderStep, 'repo' | 'dtype' | 'external_data'>,
	modelHost: string
): Promise<boolean> {
	if (typeof caches === 'undefined') return false;
	// The library names a `q8` file `_quantized`.
	const suffix = step.dtype === 'q8' ? 'quantized' : step.dtype;
	const weights = `_${suffix}.onnx${step.external_data ? '_data' : ''}`;
	try {
		// The library keeps each file it downloads in this cache, under its address.
		const kept = await (await caches.open('transformers-cache')).keys();
		return kept.some(({ url }) => url.startsWith(`${modelHost}/${step.repo}/`) && url.includes(weights));
	} catch {
		return false;
	}
}
