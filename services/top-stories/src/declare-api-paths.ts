/** Which fixed first-party HTTP paths identify Top stories selection and its availability? */
// The date identifies this HTTP protocol, not a runtime setting.
export const TOP_STORIES_HTTP_VERSION = "2026-12-05" as const;
export const SELECT_TOP_STORIES_PATH = `/api/${TOP_STORIES_HTTP_VERSION}/select-top-stories` as const;
export const GET_TOP_STORIES_HEALTH_PATH = `/api/${TOP_STORIES_HTTP_VERSION}/get-top-stories-health` as const;
