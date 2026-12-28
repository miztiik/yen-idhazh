/** Which messages pass between the reading page and its voice worker? */
import { z } from 'zod';

const WeightedWordSchema = z.strictObject({ from: z.number(), to: z.number(), weight: z.number(), pause: z.number() });
const VoiceStatusSchema = z.strictObject({ id: z.string(), bytes: z.number().nullable(), ready: z.boolean() });
const WorkerConfigSchema = z.strictObject({
	voice_base_url: z.url(),
	espeak_module_url: z.url(),
	cache_name: z.string().min(1),
	voices: z.array(z.string()).min(1),
	max_phonemes: z.number().int().positive(),
	pause_weight: z.number().min(0)
});

export const VoiceRequestSchema = z.discriminatedUnion('type', [
	z.strictObject({ type: z.literal('configure'), config: WorkerConfigSchema }),
	z.strictObject({ type: z.literal('fetch'), voice: z.string() }),
	z.strictObject({
		type: z.literal('synthesize'),
		id: z.number().int(),
		voice: z.string(),
		text: z.string().min(1),
		first: z.boolean(),
		last: z.boolean()
	})
]);

export const VoiceReplySchema = z.discriminatedUnion('type', [
	z.strictObject({ type: z.literal('downloading'), voice: z.string(), received: z.number(), total: z.number() }),
	z.strictObject({ type: z.literal('catalogue'), voices: z.array(VoiceStatusSchema) }),
	z.strictObject({ type: z.literal('fetched'), voice: z.string(), failed: z.string().nullable() }),
	z.strictObject({
		type: z.literal('sentence'),
		id: z.number().int(),
		samples: z.instanceof(Float32Array),
		words: z.array(WeightedWordSchema)
	}),
	z.strictObject({
		type: z.literal('failed'),
		id: z.number().int(),
		stage: z.enum(['download', 'speech']),
		message: z.string()
	})
]);

export type VoiceRequest = z.infer<typeof VoiceRequestSchema>;
export type VoiceReply = z.infer<typeof VoiceReplySchema>;
export type VoiceStatus = z.infer<typeof VoiceStatusSchema>;
export type WorkerConfig = z.infer<typeof WorkerConfigSchema>;
export type SentenceRequest = Omit<Extract<VoiceRequest, { type: 'synthesize' }>, 'type' | 'id'>;
