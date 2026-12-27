/** The validated messages crossing between the page and its speech worker. */
import { BrowserSpeechConfigSchema } from '@idhazh/common-contracts/config-files/browser-speech-config';
import { z } from 'zod';

const IdSchema = z.int().positive();

export const BrowserSpeechWorkerRequestSchema = z.discriminatedUnion('op', [
	z.strictObject({
		op: z.literal('load'),
		config: BrowserSpeechConfigSchema,
		model: z.instanceof(Uint8Array)
	}),
	z.strictObject({
		op: z.literal('speak'),
		id: IdSchema,
		text: z.string().min(1)
	}),
	z.strictObject({ op: z.literal('stop') })
]);

export const BrowserSpeechWorkerReplySchema = z.discriminatedUnion('op', [
	z.strictObject({
		op: z.literal('loaded'),
		info: z.record(z.string(), z.unknown())
	}),
	z.strictObject({
		op: z.literal('chunk'),
		id: IdSchema,
		samples: z.instanceof(Float32Array)
	}),
	z.strictObject({
		op: z.literal('done'),
		id: IdSchema,
		audio_s: z.number().nonnegative(),
		compute_ms: z.number().nonnegative()
	}),
	z.strictObject({
		op: z.literal('error'),
		id: IdSchema.nullable(),
		message: z.string().min(1)
	})
]);

export type BrowserSpeechWorkerRequest = z.infer<typeof BrowserSpeechWorkerRequestSchema>;
export type BrowserSpeechWorkerReply = z.infer<typeof BrowserSpeechWorkerReplySchema>;
