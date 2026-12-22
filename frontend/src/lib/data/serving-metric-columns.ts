/** Normalize old Task Performance files before either query door exposes their columns. */
export const SERVING_SERIES = {
	promptTokens: 'llamacpp:prompt_tokens_total',
	promptSeconds: 'llamacpp:prompt_seconds_total',
	generationTokens: 'llamacpp:tokens_predicted_total',
	generationSeconds: 'llamacpp:tokens_predicted_seconds_total',
	contextPeak: 'llamacpp:n_tokens_max'
} as const;
export const SERVING_COLUMN_NAMES: ReadonlySet<string> = new Set(Object.values(SERVING_SERIES));
const LEGACY_SERVING_COLUMNS = {
	server_prompt_tokens: SERVING_SERIES.promptTokens,
	server_prompt_seconds: SERVING_SERIES.promptSeconds,
	server_generation_tokens: SERVING_SERIES.generationTokens,
	server_generation_seconds: SERVING_SERIES.generationSeconds,
	server_context_peak_tokens: SERVING_SERIES.contextPeak
} as const;

export function nativeServingColumns(
	source: string,
	present: ReadonlySet<string>
): { source: string; columns: ReadonlySet<string> } {
	const excluded: string[] = [];
	const aliases: string[] = [];
	const columns = new Set(present);
	for (const [older, native] of Object.entries(LEGACY_SERVING_COLUMNS)) {
		if (!present.has(older)) continue;
		const oldColumn = `"${older}"`;
		const nativeColumn = `"${native}"`;
		excluded.push(oldColumn);
		columns.delete(older);
		if (present.has(native)) {
			excluded.push(nativeColumn);
			aliases.push(`coalesce(${nativeColumn}, ${oldColumn}) AS ${nativeColumn}`);
		} else {
			aliases.push(`${oldColumn} AS ${nativeColumn}`);
		}
		columns.add(native);
	}
	return aliases.length === 0 ? { source, columns: present } : {
		source: `(SELECT * EXCLUDE (${excluded.join(', ')}), ${aliases.join(', ')} FROM ${source})`,
		columns
	};
}
