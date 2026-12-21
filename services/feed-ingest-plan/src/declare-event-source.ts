/** Identify the planner's logical producer independently of deployment or source paths. */
export const PLANNER_EVENT_SOURCE: string = "/services/feed-ingest-plan";

// Delivery owns the event even when the shared listener relays it.
export const DELIVERY_EVENT_SOURCE = "/services/data-delivery";
