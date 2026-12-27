/** How loud, and with what pauses, is each voice meant to sound? */
import { z } from 'zod';
import { joinStream, normJoin } from './vendor/mesm-tts/flow.mjs';

// Loudness is soft-limited above this peak, so a raised voice never clips.
const KNEE = 0.9;

const TuningSchema = z.object({
	gain_db: z.number().min(-24).max(24),
	join: z.object({ gap_scale: z.number().min(0).max(1), lead_keep_s: z.number().min(0).max(1) }).nullable(),
	files: z.array(z.object({ path: z.string(), bytes: z.number().int().positive() })).default([])
});
const PublisherVoicesSchema = z.object({ voices: z.record(z.string(), z.unknown()) });

export type VoiceTuning = {
	gainDb: number;
	join: { gap_scale: number; lead_keep_s: number } | null;
	bytes: number | null;
};

/** Reads numbers only; a voice the publisher no longer describes plays untuned. */
export function readVoiceTunings(json: string, voices: readonly string[]): Map<string, VoiceTuning> {
	const tunings = new Map<string, VoiceTuning>();
	let listed: Record<string, unknown> = {};
	try {
		listed = PublisherVoicesSchema.parse(JSON.parse(json)).voices;
	} catch (error) {
		console.warn('The voice tuning list could not be read.', error);
	}
	for (const id of voices) {
		const found = TuningSchema.safeParse(listed[id]);
		if (!found.success) continue;
		const { gain_db, join, files } = found.data;
		tunings.set(id, {
			gainDb: gain_db,
			join,
			bytes: files.find((file) => file.path === `web/voices/${id}.pdn`)?.bytes ?? null
		});
	}
	return tunings;
}

/** One sentence's audio from its engine pieces: the publisher's pause trimming first, then its level. */
export async function tuneSentence(
	pieces: readonly Float32Array[],
	tuning: VoiceTuning | undefined,
	first: boolean,
	last: boolean
): Promise<Float32Array<ArrayBuffer>> {
	const join = normJoin(tuning?.join ?? null);
	const parts: Float32Array[] = [];
	for (const [index, piece] of pieces.entries()) {
		const position = first && index === 0 ? 0 : 1;
		const closes = last && index === pieces.length - 1;
		for await (const part of joinStream(position, [piece], join, async () => closes)) parts.push(part);
	}
	const samples = new Float32Array(parts.reduce((length, part) => length + part.length, 0));
	let offset = 0;
	for (const part of parts) {
		samples.set(part, offset);
		offset += part.length;
	}
	const gain = 10 ** ((tuning?.gainDb ?? 0) / 20);
	for (let index = 0; index < samples.length; index += 1) {
		const scaled = samples[index]! * gain;
		const size = Math.abs(scaled);
		samples[index] = size <= KNEE ? scaled : Math.sign(scaled) * (KNEE + (1 - KNEE) * Math.tanh((size - KNEE) / (1 - KNEE)));
	}
	return samples;
}
