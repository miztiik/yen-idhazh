/** How does one store operation travel: a versioned JSON POST, then a checked reply or a named refusal? */
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { z } from "zod";

export type Transport = (request: Request) => Promise<Response>;

export class StoreRefusal extends Error {
  constructor(readonly service: string, readonly code: string, readonly status: number) {
    super(`${service} refused: ${code} (${status})`);
    this.name = "StoreRefusal";
  }
}

const RefusalSchema = z.object({ status: z.literal("refused"), code: z.string().max(64) });

// Loads, checkpoints and publishes answer only when their files are written, so no request timeout and no proxy.
const loopback: Transport = request => fetch(request, { proxy: "", timeout: false } as RequestInit & { timeout: false });

export type StoreCall = <Result>(path: string, body: object, schema: z.ZodType<Result>) => Promise<Result>;

export function createStoreCall(input: {
  service: string;
  origin: string;
  version: string;
  maxResponseBytes: number;
  signal: AbortSignal;
  send?: Transport;
}): StoreCall {
  const send = input.send ?? loopback;
  return async <Result>(path: string, body: object, schema: z.ZodType<Result>) => {
    const response = await send(new Request(new URL(path, input.origin), {
      method: "POST", redirect: "error", signal: input.signal,
      headers: { "content-type": "application/json" }, body: JSON.stringify({ version: input.version, ...body }),
    }));
    const reply = await readOwnedResponse(response, input.maxResponseBytes);
    if (response.status !== 200) {
      const refusal = RefusalSchema.safeParse(reply);
      throw new StoreRefusal(input.service, refusal.success ? refusal.data.code : "UNREADABLE_REPLY", response.status);
    }
    return schema.parse(reply);
  };
}

/** The items in order, at most `size` in each group. */
export function inBatches<Item>(items: readonly Item[], size: number): Item[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}
