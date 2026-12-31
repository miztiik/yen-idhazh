/** Did a request fail inside the chat model, so another model should answer? */
export class ModelRunError extends Error {
	constructor(cause: unknown) {
		super(cause instanceof Error ? cause.message : String(cause), { cause });
		this.name = 'ModelRunError';
	}
}
