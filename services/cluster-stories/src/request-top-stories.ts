/** How does the cluster service request and validate Top stories lead selection over loopback? */
import { readFile } from "node:fs/promises";
import { writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { z } from "zod";
import {
  SELECT_TOP_STORIES_PATH, SelectTopStoriesRequestSchema, SelectTopStoriesResponseSchema,
} from "./declare-top-stories-client-contracts";
import type { SelectTopStoriesResponse } from "./declare-top-stories-client-contracts";
import { ClusterTopStoriesError } from "./cluster-errors";
import { LoopbackOriginSchema } from "./declare-cluster-contracts";
import type {
  AssembleStoryItem, Cluster, ProjectedStoryItem, TopStoriesSelectionInput,
} from "./declare-cluster-contracts";
import { resolveClusterConfig } from "./load-cluster-settings";
import { containsPublishedAlnum } from "./story-unicode";

const HonoAssemblySchema = z.object({
  listeners: z.object({
    assembly: z.object({
      hostname: z.enum(["127.0.0.1", "::1"]),
      port: z.int().positive().max(65535),
    }),
  }),
});

export function formatLoopbackOrigin(hostname: "127.0.0.1" | "::1", port: number): string {
  return LoopbackOriginSchema.parse(`http://${hostname === "::1" ? "[::1]" : hostname}:${port}`);
}

export async function readCommittedTopStoriesOrigin(root: string): Promise<string> {
  const file = await resolveClusterConfig(root, "config/hono-server.json");
  const parsed = HonoAssemblySchema.parse(
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readFile(file))),
  );
  return formatLoopbackOrigin(parsed.listeners.assembly.hostname, parsed.listeners.assembly.port);
}

export async function requestTopStories(input: {
  date: string;
  items: readonly AssembleStoryItem[];
  projectedItems: readonly ProjectedStoryItem[];
  clusters: readonly Cluster[];
  selection: TopStoriesSelectionInput;
  origin: string;
  operation: OperationMetadata;
  signal: AbortSignal;
}): Promise<SelectTopStoriesResponse> {
  let origin: string;
  try {
    origin = LoopbackOriginSchema.parse(input.origin);
  } catch (error) {
    throw new ClusterTopStoriesError("Invalid Top stories listener origin", { cause: error });
  }
  const projectedById = new Map(input.projectedItems.map(item => [item.item_id, item]));
  let requestPayload: z.infer<typeof SelectTopStoriesRequestSchema>;
  try {
    requestPayload = SelectTopStoriesRequestSchema.parse({
      date: input.date,
      now: input.selection.generated_at,
      items: input.items.map(item => ({
        item_id: item.item_id,
        section_id: item.section_id,
        title: item.title,
        summary_has_readable_text: containsPublishedAlnum(item.summary),
        source_id: item.source_id,
        source_name: item.source_name,
        published_at: item.published_at,
        time_source: item.time_source,
        band: item.band,
        truncated: item.truncated,
        rank_score: item.rank_score,
        carried_by: item.carried_by,
        same_story_as: projectedById.get(item.item_id)?.same_story_as ?? null,
      })),
      story_clusters: input.clusters
        .filter(cluster => cluster.faithful_outlets_today >= 1)
        .map(({ full_member_item_ids: _full, ...signal }) => signal),
      watchlist: input.selection.watchlist,
      desk_names: input.selection.desk_names,
      policy: input.selection.policy,
    });
  } catch (error) {
    throw new ClusterTopStoriesError("Invalid Top stories selection request", { cause: error });
  }

  const deadline = AbortSignal.any([
    input.signal,
    AbortSignal.timeout(input.selection.request_timeout_ms),
  ]);
  let raw: unknown;
  try {
    const response = await fetch(new URL(SELECT_TOP_STORIES_PATH, origin), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Encoding": "identity",
        ...writeTraceContext(input.operation),
      },
      body: JSON.stringify(requestPayload),
      redirect: "error",
      proxy: "",
      signal: deadline,
    });
    if (response.status !== 200) {
      throw new ClusterTopStoriesError(`Top stories returned HTTP ${response.status}`);
    }
    raw = await readOwnedResponse(response, input.selection.max_response_bytes);
  } catch (error) {
    if (error instanceof ClusterTopStoriesError) throw error;
    throw new ClusterTopStoriesError("Top stories request failed", { cause: error });
  }

  let result: SelectTopStoriesResponse;
  try {
    result = SelectTopStoriesResponseSchema.parse(raw);
  } catch (error) {
    throw new ClusterTopStoriesError("Malformed Top stories response", { cause: error });
  }
  if (result.date !== input.date) {
    throw new ClusterTopStoriesError("Top stories response date disagrees with request");
  }
  if (result.stats.selected_count !== result.leads.length) {
    throw new ClusterTopStoriesError("Top stories selected_count disagrees with leads");
  }
  const unfolded = new Set(
    input.projectedItems.filter(item => item.same_story_as === null).map(item => item.item_id),
  );
  const seen = new Set<string>();
  for (const [index, lead] of result.leads.entries()) {
    if (lead.position !== index + 1 || seen.has(lead.item_id) || !unfolded.has(lead.item_id)) {
      throw new ClusterTopStoriesError("Top stories returned invalid or folded lead item");
    }
    seen.add(lead.item_id);
  }
  return result;
}
