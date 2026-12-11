/** What did a planted-canary route answer: its parsed body, or a failure that names only the route's typed code? */
import type { z } from "zod";
import type { HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";
import { CanaryRouteErrorSchema } from "../src/declare-canary-routes";

export async function readCanaryRouteAnswer<Shape extends z.ZodType>(input: {
  reply: Response;
  schema: Shape;
  failure: Pick<HttpChildFailurePolicy, "create">;
  code: string;
}): Promise<z.output<Shape>> {
  const { reply } = input;
  if (reply.status !== 200) {
    const error = CanaryRouteErrorSchema.safeParse(await reply.json().catch(() => null));
    throw input.failure.create(
      input.code,
      `Guardrails API returned HTTP ${reply.status}${error.success ? ` (${error.data.code})` : ""}`,
    );
  }
  return input.schema.parse(await reply.json());
}
