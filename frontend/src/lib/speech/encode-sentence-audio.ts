/** What playable file and silent edges do one sentence's voice samples make? */

// Amplitude below which a sample counts as silence.
const SILENCE = 0.01;

export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
	const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
	const text = (offset: number, value: string) => {
		for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
	};
	text(0, 'RIFF');
	view.setUint32(4, 36 + samples.length * 2, true);
	text(8, 'WAVE');
	text(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true); // PCM
	view.setUint16(22, 1, true); // mono
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	text(36, 'data');
	view.setUint32(40, samples.length * 2, true);
	samples.forEach((sample, index) => {
		view.setInt16(44 + index * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true);
	});
	return new Blob([view], { type: 'audio/wav' });
}

export function silentEdges(samples: Float32Array, sampleRate: number): { lead: number; trail: number } {
	const voiced = (sample: number) => Math.abs(sample) > SILENCE;
	const first = samples.findIndex(voiced);
	if (first < 0) return { lead: 0, trail: 0 };
	const last = samples.findLastIndex(voiced);
	return { lead: first / sampleRate, trail: (samples.length - 1 - last) / sampleRate };
}
