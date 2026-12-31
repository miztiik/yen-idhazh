/** How does the daily run call one Thinkle route and read its answer by its contract? */
import type { z } from "zod";
import { ThinkleRefusalSchema, type ThinkleRefusalCode } from "./declare-thinkle-contracts";

export type CallThinkle = <Result>(path: string, body: unknown, result: z.ZodType<Result>, signal: AbortSignal) => Promise<Result>;

export class ThinkleCallRefused extends Error {
  constructor(readonly code: ThinkleRefusalCode) {
    super(`Thinkle refused: ${code}`);
    this.name = "ThinkleCallRefused";
  }
}

// A write can take many minutes; only the run's own signal ends it.
const fetchUntimed = (request: Request): Promise<Response> => fetch(request, { timeout: false } as RequestInit);

export function createThinkleCaller(
  origin: string, send: (request: Request) => Response | Promise<Response> = fetchUntimed,
): CallThinkle {
  return async (path, body, result, signal) => {
    const response = await send(new Request(new URL(path, origin), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal,
    }));
    const payload: unknown = await response.json();
    if (response.status === 200) return result.parse(payload);
    const refusal = ThinkleRefusalSchema.safeParse(payload);
    throw new ThinkleCallRefused(refusal.success ? refusal.data.code : "THINKLE_OPERATION_FAILED");
  };
}
