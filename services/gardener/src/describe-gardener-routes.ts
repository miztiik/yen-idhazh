/** Which OpenAPI document describes the routes one Gardener role serves, and no others? */
import { z } from "zod";
import {
  GARDENER_ADMISSION_STATUSES, GARDENER_LEASE_HEADER, GARDENER_REFUSAL_CODES, GARDENER_ROUTE_VERSION, GARDENER_ROUTES,
  gardenerRefusalStatus, GardenerHealthSchema, GardenerRefusalSchema,
} from "./declare-gardener-protocol";
import type { GardenerCommandRoute, GardenerRole } from "./declare-gardener-protocol";
import type { GardenerRouteImplementation } from "./declare-gardener-route";

const refusalStatuses = [...new Set([
  ...GARDENER_ADMISSION_STATUSES.filter(status => status !== 404 && status !== 405),
  ...GARDENER_REFUSAL_CODES.map(gardenerRefusalStatus),
])].sort((left, right) => left - right);

// `plan-gardener-shards` is `PlanGardenerShards` in a component name.
function nameComponent(route: string): string {
  return route.split("-").map(word => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`).join("");
}

/** Derived from the route contracts, so it can neither list a route the role is not served nor drift from them. */
export function describeGardenerRoutes(
  role: GardenerRole, served: ReadonlyMap<GardenerCommandRoute, GardenerRouteImplementation>,
) {
  const reference = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const content = (name: string) => ({ "application/json": { schema: reference(name) } });
  const refusal = { description: "Refused", content: content("GardenerRefusal") };
  const refusals = Object.fromEntries(refusalStatuses.map(status => [status, refusal]));
  const paths: Record<string, unknown> = {
    [GARDENER_ROUTES["get-gardener-health"].path]: { get: { responses: {
      200: { description: "Gardener health", content: content("GardenerHealth") }, 403: refusal,
    } } },
    [GARDENER_ROUTES["get-gardener-schema"].path]: { get: { responses: {
      200: { description: "OpenAPI document" }, 403: refusal,
    } } },
  };
  const schemas: Record<string, unknown> = {
    GardenerRefusal: z.toJSONSchema(GardenerRefusalSchema),
    GardenerHealth: z.toJSONSchema(GardenerHealthSchema),
  };
  for (const [name, implementation] of served) {
    const component = nameComponent(name);
    paths[GARDENER_ROUTES[name].path] = { post: {
      requestBody: { required: true, content: content(`${component}Request`) },
      responses: { 200: { description: "Answered", content: content(`${component}Result`) }, ...refusals },
    } };
    schemas[`${component}Request`] = z.toJSONSchema(implementation.request);
    schemas[`${component}Result`] = z.toJSONSchema(implementation.result);
  }
  return {
    openapi: "3.1.0",
    info: { title: `Gardener, ${role} role`, version: GARDENER_ROUTE_VERSION },
    security: [{ GardenerLease: [] }],
    paths,
    components: {
      securitySchemes: { GardenerLease: { type: "apiKey", in: "header", name: GARDENER_LEASE_HEADER } },
      schemas,
    },
  };
}
