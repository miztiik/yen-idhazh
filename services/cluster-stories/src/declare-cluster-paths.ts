/** Which dated routes and private header identify the cluster HTTP family? */
export const CLUSTER_VERSION = "2026-12-06";
export const ASSEMBLE_STORY_DAY_VERSION = "2026-12-10";
const prefix = `/api/${CLUSTER_VERSION}`;
export const CLUSTER_PATH = `${prefix}/cluster-stories`;
export const DRAW_PATH = `${prefix}/draw-story-pairs`;
export const ASSEMBLE_STORY_DAY_PATH = `/api/${ASSEMBLE_STORY_DAY_VERSION}/assemble-story-day`;
export const RECORD_STORY_CLUSTERS_PATH = `/api/${ASSEMBLE_STORY_DAY_VERSION}/record-story-clusters`;
export const HEALTH_PATH = `${prefix}/get-cluster-stories-health`;
export const SCHEMA_PATH = `${prefix}/get-cluster-stories-schema`;
export const LEASE_HEADER = "x-cluster-stories-lease";
