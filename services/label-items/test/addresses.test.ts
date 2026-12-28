import { expect, test } from "bun:test";
import { canonicaliseAddress } from "../src/canonicalise-address";
import { findRegistrableDomain } from "../src/find-registrable-domain";
import { assignPublishers, publisherParts } from "../src/name-publishers";

const GENERIC = new Set(["blog", "feed", "feeds", "mail", "news", "newsletter", "rss", "stories", "web", "www2"]);
const ORDER = ["registered_name", "public_suffix", "host"] as const;

test("two spellings of one story share one address", () => {
  for (const given of [
    "https://blog.example-lab.org/2026/08/model-release",
    "https://www.blog.example-lab.org/2026/08/model-release/",
    "https://blog.example-lab.org:443/2026/08/model-release#discussion",
    "HTTPS://Blog.Example-Lab.ORG/2026/08/model-release",
    "https://blog.example-lab.org/2026/08/model-release?utm_source=x&ref=y",
  ]) expect(canonicaliseAddress(given)).toBe("https://blog.example-lab.org/2026/08/model-release");
  expect(canonicaliseAddress("https://x.example/a?b=2&utm_source=n&a=1")).toBe("https://x.example/a?a=1&b=2");
  expect(canonicaliseAddress("https://x.example/")).toBe("https://x.example/");
});

test("unicode addresses become one ASCII address, with the IDNA 2003 host spelling", () => {
  expect(canonicaliseAddress("https://m\u00fcnich.example/stra\u00dfe?topic=\u4e16\u754c"))
    .toBe("https://xn--mnich-kva.example/stra%C3%9Fe?topic=%E4%B8%96%E7%95%8C");
  expect(canonicaliseAddress("https://stra\u00dfe.example/%e2%80%95")).toBe("https://strasse.example/%E2%80%95");
  expect(() => canonicaliseAddress("https://x.example:abc/")).toThrow("port is not a number");
});

test("an outlet is named by its own label, not by the platform it publishes on", () => {
  for (const [url, expected] of [
    ["https://chipbriefing.substack.com/p/one", "chipbriefing"],
    ["https://www.bbc.co.uk/news/articles/three", "bbc"],
    ["https://economictimes.indiatimes.com/five", "economictimes"],
    ["https://newsletter.semianalysis.com/p/seven", "semianalysis"],
    ["https://blog.google/eight", "blog"],
  ] as const) expect(publisherParts(url, GENERIC).name).toBe(expected);
  expect(findRegistrableDomain("https://timesofindia.indiatimes.com/x")).toBe("indiatimes.com");
  expect(findRegistrableDomain("https://aleximas.substack.com/p/x")).toBe("substack.com");
  expect(findRegistrableDomain("https://www.bbc.co.uk/news/x")).toBe("bbc.co.uk");
});

test("only colliding publisher keys are lengthened, in the configured order", () => {
  const urls = [
    "https://news.bbc.co.uk/one", "https://news.ycombinator.com/two", "https://chipbriefing.substack.com/three",
  ];
  const { keys, lengthened } = assignPublishers(urls, new Set(), ORDER);
  expect(Object.fromEntries(keys)).toEqual({
    "news.bbc.co.uk": "news-bbc", "news.ycombinator.com": "news-ycombinator", "chipbriefing.substack.com": "chipbriefing",
  });
  expect(Object.keys(lengthened).sort()).toEqual(["news-bbc", "news-ycombinator"]);
  expect(assignPublishers(urls, new Set(), ["public_suffix", "host"]).keys.get("news.bbc.co.uk")).toBe("news-co-uk");
  expect(assignPublishers(["https://---.example.com/one"], GENERIC, ORDER).keys.get("---.example.com")).toBe("example");
});
