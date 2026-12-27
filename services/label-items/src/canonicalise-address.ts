/** Which single address do two spellings of one article share? */
import { domainToASCII } from "node:url";
import {
  hostnameOf, InvalidAddressError, joinAddress, portOf, splitAddress,
} from "./split-address";
import type { AddressParts } from "./split-address";
import { compareCodePoints, trimText } from "./split-article-text";

// Campaign and click identifiers differ per referrer, so keeping them would file one story as several.
const TRACKING_PREFIX = "utm_";
const TRACKING_KEYS = new Set([
  "cmpid", "fbclid", "gclid", "igshid", "mc_cid", "mc_eid", "mkt_tok", "msclkid", "ref", "referrer", "s", "src",
]);
const DEFAULT_PORTS: Readonly<Record<string, number>> = { http: 80, https: 443 };

const PATH_SAFE = "/:@!$&'()*+,;=-._~%";
const QUERY_SAFE = "/?:@!$&'()*+,;=[]-._~%";
const USERINFO_SAFE = "!$&'()*+,;=:%-._~";
const AUTHORITY_SAFE = ":@!$&'()*+,;=[]%-._~";
const ALWAYS_SAFE = /^[A-Za-z0-9_.~-]$/;

export function canonicaliseAddress(url: string): string {
  const parts = splitAddress(encodeForTransport(url));
  const scheme = parts.scheme.toLowerCase();
  let host = (hostnameOf(parts.netloc) ?? "").replace(/^www\./, "");
  const port = portOf(parts.netloc);
  if (port !== null && port !== 0 && port !== DEFAULT_PORTS[scheme]) host = `${host}:${port}`;
  const path = parts.path.replace(/\/+$/, "") || "/";
  const kept = readQuery(parts.query)
    .filter(([key]) => !TRACKING_KEYS.has(key.toLowerCase()) && !key.toLowerCase().startsWith(TRACKING_PREFIX))
    .sort((a, b) => compareCodePoints(a[0], b[0]) || compareCodePoints(a[1], b[1]));
  const query = kept.map(([key, value]) => `${key}=${value}`).join("&");
  return encodeForTransport(joinAddress({ scheme, netloc: host, path, query, fragment: "" }));
}

/** The address with an ASCII host and UTF-8 percent-encoded components. */
export function encodeForTransport(url: string): string {
  const parts = splitAddress(trimText(url));
  const port = portOf(parts.netloc);
  return joinAddress({
    scheme: parts.scheme,
    netloc: asciiAuthority(parts, port),
    path: encodeComponent(parts.path, PATH_SAFE),
    query: encodeComponent(parts.query, QUERY_SAFE),
    fragment: encodeComponent(parts.fragment, QUERY_SAFE),
  });
}

function asciiAuthority(parts: AddressParts, port: number | null): string {
  const host = hostnameOf(parts.netloc);
  if (host === null) return quoteText(parts.netloc, AUTHORITY_SAFE);
  const ascii = host.includes(":") ? `[${host}]` : asciiHost(host);
  const at = parts.netloc.lastIndexOf("@");
  const prefix = at < 0 ? "" : `${quoteText(parts.netloc.slice(0, at), USERINFO_SAFE)}@`;
  return `${prefix}${ascii}${port === null ? "" : `:${port}`}`;
}

/** IDNA 2003, which keeps a sharp s as ss rather than encoding it. */
function asciiHost(host: string): string {
  const labels = /^[\x00-\x7f]*$/.test(host) ? host.split(".") : host.split(/[.\u3002\uff0e\uff61]/);
  const trailing = labels.length > 1 && labels.at(-1) === "";
  if (trailing) labels.pop();
  const encoded = labels.map(label => {
    let ascii = label;
    if (!/^[\x00-\x7f]*$/.test(label)) {
      const mapped = label.replaceAll("\u00df", "ss").replaceAll("\u03c2", "\u03c3").replace(/[\u200c\u200d]/g, "");
      ascii = domainToASCII(`${mapped}.x`).replace(/\.x$/, "");
    }
    if (ascii.length === 0 || ascii.length >= 64) throw new InvalidAddressError("host label is empty or too long");
    return ascii;
  });
  return trailing ? `${encoded.join(".")}.` : encoded.join(".");
}

function quoteText(value: string, safe: string): string {
  if (/\p{Surrogate}/u.test(value)) throw new InvalidAddressError("address is not valid");
  return Array.from(new TextEncoder().encode(value), byte => {
    const character = String.fromCharCode(byte);
    return byte < 128 && (ALWAYS_SAFE.test(character) || safe.includes(character))
      ? character : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }).join("");
}

function encodeComponent(value: string, safe: string): string {
  return quoteText(value, safe).replace(/%[0-9a-fA-F]{2}/g, escape => escape.toUpperCase());
}

function unquoteText(value: string): string {
  const bytes: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const hex = value.slice(index + 1, index + 3);
    if (value[index] === "%" && /^[0-9a-fA-F]{2}$/.test(hex)) {
      bytes.push(Number.parseInt(hex, 16));
      index += 2;
    } else {
      bytes.push(...new TextEncoder().encode(value[index]!));
    }
  }
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(new Uint8Array(bytes));
}

function readQuery(query: string): [string, string][] {
  return query.split("&").filter(pair => pair !== "").map(pair => {
    const at = pair.indexOf("=");
    const [name, value] = at < 0 ? [pair, ""] : [pair.slice(0, at), pair.slice(at + 1)];
    return [unquoteText(name.replaceAll("+", " ")), unquoteText(value.replaceAll("+", " "))];
  });
}
