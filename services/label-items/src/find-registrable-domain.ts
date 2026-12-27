/** Which registered domain does this address belong to, on the ICANN part of the public suffix list? */
import { isIPv4, isIPv6 } from "node:net";
import { getDomain, getPublicSuffix } from "tldts";
import { hostnameOf, splitAddress } from "./split-address";

const SUFFIX_OPTIONS = { allowPrivateDomains: false, validateHostname: false, detectIp: false, extractHostname: false };

export function findRegistrableDomain(url: string): string {
  const found = lookUp(url);
  if (found !== null) return found.toLowerCase();
  const host = url.includes("//") ? (url.split("/")[2] ?? "").toLowerCase() : url.toLowerCase();
  return host.replace(/^www\./, "");
}

function lookUp(url: string): string | null {
  if (url === "") return null;
  let netloc: string;
  try {
    netloc = splitAddress(url.replaceAll("&amp;", "&").replace(/&#0*38;|&#x0*26;/gi, "&")).netloc;
  } catch {
    return null;
  }
  let host = hostnameOf(netloc);
  if (host !== null && host.endsWith(".") && !host.endsWith("..")) host = host.slice(0, -1);
  if (host !== null && (host.includes(":") || /\d$/.test(host))) {
    const ip = canonicalIp(host);
    if (ip !== null) return ip;
  }
  if (netloc.split(":").length > 2) {
    const bare = netloc.slice(netloc.lastIndexOf("@") + 1).replace(/(?<!\.)\.$/, "");
    const ip = canonicalIp(bare);
    if (ip !== null) return ip;
  }
  return registrableDomain(host);
}

function canonicalIp(candidate: string): string | null {
  if (isIPv4(candidate)) return candidate;
  return isIPv6(candidate) ? new URL(`http://[${candidate}]/`).hostname.slice(1, -1) : null;
}

function registrableDomain(host: string | null): string | null {
  if (host === null || host === "" || host.includes(":") || host.includes("..")) return null;
  const labels = host.replace(/^\.+|\.+$/g, "").split(".");
  if (labels.length < 2 || /^(?:[0-9]+|0[xX][0-9a-fA-F]*)$/.test(labels.at(-1)!)) return null;
  const name = labels.join(".");
  return getDomain(name, SUFFIX_OPTIONS)
    ?? (getPublicSuffix(name, SUFFIX_OPTIONS) === name ? name : null);
}
