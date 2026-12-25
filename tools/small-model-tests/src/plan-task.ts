/** What does one task ask a model, and how is its answer checked? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import type { CompletionRequest } from "@idhazh/serve-small-model/contracts";
import { z } from "zod";
import type { TaskName, TaskSettings } from "./declare-test-contracts";

export const TaxonomySchema = z.object({
  stance_axes: z.array(z.object({
    id: z.string().min(1),
    question: z.string(),
    decline_id: z.string().min(1),
    poles: z.array(z.object({ id: z.string().min(1), definition: z.string() })).min(1),
    status: z.string(),
  })),
  tags: z.array(z.object({ id: z.string().min(1), definition: z.string(), status: z.string() })),
});
export type Taxonomy = z.infer<typeof TaxonomySchema>;

export type TaskPlan = { system: string; answer: z.ZodType<Record<string, unknown>>; settings: TaskSettings };

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\$([a-z][a-z0-9_]*)/gu, (_match, key: string) => {
    const value = values[key];
    if (value === undefined) throw new Error(`Prompt has an unknown placeholder ${key}`);
    return value;
  });
}

export function planTask(input: {
  task: TaskName; settings: TaskSettings; prompt: string; taxonomy: Taxonomy; minSummaryChars: number;
}): TaskPlan {
  const { task, settings, prompt, taxonomy, minSummaryChars } = input;
  if (task === "summarize") {
    return {
      settings,
      system: prompt,
      answer: z.strictObject({ title: z.string().min(1), summary: z.string().min(minSummaryChars) }),
    };
  }
  if (task === "stance") {
    const axes = taxonomy.stance_axes.filter(axis => axis.status === "active");
    const stances = Object.fromEntries(axes.map(axis =>
      [axis.id, z.enum([axis.decline_id, ...axis.poles.map(pole => pole.id)])]));
    return {
      settings,
      system: fill(prompt, { stance_axes: axes.map(axis =>
        `- ${axis.id} (${axis.question}): ${axis.poles.map(pole => `${pole.id}: ${pole.definition}`).join("; ")} (else ${axis.decline_id})`,
      ).join("\n") }),
      answer: z.strictObject({ stances: z.strictObject(stances) }),
    };
  }
  const tags = taxonomy.tags.filter(tag => tag.status === "active");
  return {
    settings,
    system: fill(prompt, { tags: tags.map(tag => `- ${tag.id}: ${tag.definition}`).join("\n") }),
    answer: z.strictObject({ tags: z.strictObject(Object.fromEntries(tags.map(tag => [tag.id, z.boolean()]))) }),
  };
}

export function buildRequest(plan: TaskPlan, model: string, article: { title: string; text: string }): CompletionRequest {
  const { prompt_file: _, ...sampling } = plan.settings;
  const { $schema: _dialect, ...schema } = z.toJSONSchema(plan.answer);
  return {
    model,
    ...sampling,
    messages: [
      { role: "system", content: plan.system },
      { role: "user", content: untrustedBlock(`Title:\n${article.title}\n\nThe item:\n${article.text}`) },
    ],
    response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema } },
  };
}

export function readAnswer(plan: TaskPlan, reply: string): Record<string, unknown> | null {
  try {
    const parsed = plan.answer.safeParse(JSON.parse(reply));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
