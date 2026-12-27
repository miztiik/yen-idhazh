/** Which outlet name does each host of a supplied URL list carry? */
import type { z } from "zod";
import type { ReferencePublisherPartSchema } from "./declare-reference-rows";
import { findRegistrableDomain } from "./find-registrable-domain";
import { splitAddress } from "./split-address";
import { compareCodePoints, foldCase, trimText } from "./split-article-text";

export type PublisherPart = z.infer<typeof ReferencePublisherPartSchema>;
type Parts = { name: string; registered: string; suffix: string; host: string };

export function slugged(words: string): string {
  return foldCase(trimText(words)).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function hostOf(url: string): string {
  return splitAddress(url).netloc.toLowerCase().split(":")[0]!.replace(/^www\./, "");
}

/** The leftmost label when it sits beside the registered domain, otherwise the registered name. */
export function publisherParts(url: string, generic: ReadonlySet<string>): Parts {
  const host = hostOf(url);
  const registered = findRegistrableDomain(url);
  const registeredName = registered.split(".")[0]!;
  let name = registeredName;
  if (host !== registered && host.endsWith(`.${registered}`)) {
    const leftmost = host.slice(0, -(registered.length + 1)).split(".")[0]!;
    if (!generic.has(slugged(leftmost))) name = leftmost;
  }
  const dot = registered.indexOf(".");
  const suffix = dot < 0 ? "" : registered.slice(dot + 1);
  return {
    name: slugged(name) || slugged(registeredName) || slugged(host),
    registered: slugged(registeredName) || slugged(host),
    suffix: slugged(suffix),
    host: slugged(host),
  };
}

/** One key per host, lengthened only where two hosts would share it. */
export function assignPublishers(
  urls: readonly string[], generic: ReadonlySet<string>, order: readonly PublisherPart[],
): { keys: Map<string, string>; lengthened: Record<string, PublisherPart> } {
  const parts = new Map<string, Parts>();
  for (const url of urls) {
    const host = hostOf(url);
    if (!parts.has(host)) parts.set(host, publisherParts(url, generic));
  }
  const sharing = new Map<string, string[]>();
  for (const [host, held] of parts) sharing.set(held.name, [...sharing.get(held.name) ?? [], host]);
  const keys = new Map<string, string>();
  const lengthened: Record<string, PublisherPart> = {};
  const taken = new Set([...sharing].filter(([, hosts]) => hosts.length === 1).map(([name]) => name));
  for (const [name, hosts] of [...sharing].sort((a, b) => compareCodePoints(a[0], b[0]))) {
    if (hosts.length === 1) {
      keys.set(hosts[0]!, name);
      continue;
    }
    for (const host of [...hosts].sort(compareCodePoints)) {
      const held = parts.get(host)!;
      const longer: Record<PublisherPart, string> = {
        registered_name: held.registered !== name ? `${name}-${held.registered}` : "",
        public_suffix: held.suffix === "" ? "" : `${name}-${held.suffix}`,
        host: held.host,
      };
      const part = order.find(option => longer[option] !== "" && !taken.has(longer[option]));
      if (part === undefined) throw new Error(`no unused publisher key for ${host}`);
      keys.set(host, longer[part]);
      lengthened[longer[part]] = part;
      taken.add(longer[part]);
    }
  }
  return { keys, lengthened };
}
