/** Unit tests for deterministic event-anchor extraction and asymmetric contradiction guards. */
import { expect, test } from "bun:test";
import { compareEventAnchors } from "../src/compare-event-anchors";
import { extractArticleEventAnchors, extractWindowEventAnchors } from "../src/extract-event-anchors";

const POLICY = {
  anchor_override_ceiling: 0.95,
  uncorroborated_merge_ceiling: 0.91,
} as const;

function anchorsFor(title: string, summary: string, sourceName = "Wire Desk", sourceId = "wire-desk") {
  return extractArticleEventAnchors({ title, summary, source_name: sourceName, source_id: sourceId });
}

test("treats missing dates, missing figures, and terse breaking briefs as unknown rather than vetoes", () => {
  const terse = anchorsFor(
    "Rotterdam Port Strike Ends After Union Vote",
    "Cargo operations resumed in Rotterdam on Thursday after union members approved a new wage package.",
  );
  const detailed = anchorsFor(
    "Rotterdam Dockworkers Ratify 14% Wage Deal on December 10",
    "Dockworkers in Rotterdam voted 78 percent in favor of a 14 percent pay package on December 10, ending EUR 18 million in port delays.",
  );

  expect(compareEventAnchors(terse, detailed, 0.86, POLICY)).toEqual({
    status: "compatible",
    corroborated: true,
  });
});

test("vetoes conflicting explicit calendar dates below 0.95 while ignoring weekdays and forecast years", () => {
  const dec19 = anchorsFor(
    "Bank of Japan Weighs Rate Move Ahead of Policy Meeting",
    "Officials in Tokyo signaled that the Bank of Japan could lift rates on December 19.",
  );
  const dec10 = anchorsFor(
    "Bank of Japan Holds Emergency Bond Operation",
    "The Bank of Japan intervened in Tokyo government bond markets on December 10.",
  );
  expect(compareEventAnchors(dec19, dec10, 0.93, POLICY)).toEqual({
    status: "veto",
    reason: "date_clash",
  });
  expect(compareEventAnchors(dec19, dec10, 0.96, POLICY).status).toBe("compatible");

  const forecastYearOnly = anchorsFor(
    "Bank of Japan Projects Gradual Tightening Path",
    "Policymakers in Tokyo projected two rate adjustments in 2027 after reviewing wage data.",
  );
  expect(forecastYearOnly.explicitDates.size).toBe(0);
  expect(compareEventAnchors(dec19, forecastYearOnly, 0.88, POLICY).status).toBe("compatible");
});

test("normalizes currency, power, and basis-point quantities with set intersection and per-unit suppression", () => {
  const bps = anchorsFor(
    "Federal Reserve Raises Rates by 25 bps",
    "The US Federal Reserve lifted its benchmark policy band by 25 basis points in Washington.",
  );
  const quarterPoint = anchorsFor(
    "US Fed Votes for Quarter-Point Hike",
    "Federal Open Market Committee policymakers voted in Washington for a 0.25% rate increase.",
  );
  expect(compareEventAnchors(bps, quarterPoint, 0.86, POLICY)).toEqual({
    status: "compatible",
    corroborated: true,
  });

  const multiPercent = anchorsFor(
    "Rotterdam Dockworkers Ratify Three-Year Wage Deal",
    "Dockworkers in Rotterdam voted 78 percent in favor of a 14 percent three-year pay package.",
  );
  const singlePercent = anchorsFor(
    "Port of Rotterdam Strike Ends After 14% Pay Agreement",
    "Operations resumed in Rotterdam after workers backed a 14% settlement.",
  );
  expect(compareEventAnchors(multiPercent, singlePercent, 0.86, POLICY)).toEqual({
    status: "compatible",
    corroborated: true,
  });

  const solar600 = anchorsFor(
    "Coal India Advances 600 MW Solar Project in Jalaun",
    "Coal India issued tenders for a 600 MW solar installation in Uttar Pradesh.",
    "SolarQuarter",
    "solarquarter",
  );
  const solar200 = anchorsFor(
    "CSPDCL Seeks Approval to Buy 200 MW Solar From SECI at Rs 2.86",
    "CSPDCL petitioned regulators to procure 200 MW of solar power from SECI at Rs 2.86 per kWh.",
    "SolarQuarter",
    "solarquarter",
  );
  expect(solar200.quantitiesByUnit.has("energy_wh")).toBe(false);
  expect(solar200.quantitiesByUnit.get("currency:INR")).toEqual([2.86]);
  expect(compareEventAnchors(solar600, solar200, 0.92, POLICY)).toEqual({
    status: "veto",
    reason: "quantity_clash",
  });

  // Hyphenated EUR scale matches standard EUR million notation; USD vs EUR does not trigger cross-currency clash.
  const eurStandard = anchorsFor(
    "ESA Signs EUR 420 Million Moon Lander Contract With Thales Alenia",
    "The European Space Agency signed a EUR 420 million contract in Paris with Thales Alenia Space.",
  );
  const eurHyphen = anchorsFor(
    "Thales Alenia Wins 420M-Euro Lunar Lander Deal",
    "ESA selected Thales Alenia Space in Paris under a 420m Euro agreement ($445 million).",
  );
  expect(compareEventAnchors(eurStandard, eurHyphen, 0.87, POLICY)).toEqual({
    status: "compatible",
    corroborated: true,
  });
});

test("binds directional place prefixes, bridges institutional initialisms, and refuses uncorroborated <0.91 pairs", () => {
  const korea = anchorsFor(
    "South Korea Launches Final RPS Solar Tender",
    "Korea Energy Agency opened its final Renewable Portfolio Standard solar auction in Seoul.",
    "pv magazine",
    "pv-magazine",
  );
  const nsw = anchorsFor(
    "Pottinger Energy Park Wins New South Wales Wind-Battery LTESA",
    "Australian Energy Market Operator Services awarded an LTESA contract to Pottinger in NSW.",
    "SolarQuarter",
    "solarquarter",
  );
  expect(korea.namedAnchors.has("south")).toBe(false);
  expect(nsw.namedAnchors.has("south")).toBe(false);
  expect(korea.namedAnchors.has("south_korea")).toBe(true);
  expect(nsw.namedAnchors.has("new_south_wales")).toBe(true);
  expect(compareEventAnchors(korea, nsw, 0.88, POLICY)).toEqual({
    status: "veto",
    reason: "uncorroborated_anchors",
  });

  // Distinct startups raising the same round amount still veto below 0.91 when named anchors are disjoint.
  const espooSeed = anchorsFor(
    "Havuja Raises EUR 10 Million Seed Round",
    "Espoo-based Havuja closed a EUR 10 million seed round led by Nordic funds.",
  );
  const tokyoSeed = anchorsFor(
    "QTREX Raises EUR 10 Million Seed Round",
    "Tokyo-based QTREX closed a EUR 10 million seed round led by AmTechs.",
  );
  expect(compareEventAnchors(espooSeed, tokyoSeed, 0.89, POLICY)).toEqual({
    status: "veto",
    reason: "uncorroborated_anchors",
  });

  // High-frequency window beat tokens (>20% of >=20 distinct URLs) are pruned from single-token anchors.
  const windowArticles = Array.from({ length: 24 }, (_, idx) => ({
    item_id: `tech-${String(idx + 1).padStart(2, "0")}`,
    source_id: `desk-${idx + 1}`,
    source_name: `Desk ${idx + 1}`,
    title: ` Brussels Host Brief ${idx + 1}`,
    summary: idx < 18
      ? `Officials in Brussels met with Vendor${idx + 1}Corp in District${idx + 1}Hall.`
      : `Engineers at Org${idx + 1}Lab tested Sensor${idx + 1}Array.`,
  }));
  const windowMap = extractWindowEventAnchors(windowArticles, 24);
  expect(windowMap.get("tech-01")!.namedAnchors.has("brussels")).toBe(false);
  expect(windowMap.get("tech-01")!.namedAnchors.has("vendor1corp")).toBe(true);
});

test("vetoes multilateral summit hubs, bilateral counterpart clashes, and single-company spokes while preserving bilateral pacts and tag codes", () => {
  const g20Cyber = anchorsFor(
    "World leaders urge AI giants to curb cyber-attacks at G20",
    "G20 middle powers Australia, Canada, Germany and Mexico met OpenAI CEO Sam Altman in Miami to curb cyber-attacks.",
  );
  const g20Burnham = anchorsFor(
    "Burnham vows to confront Putin at G20 as Zelensky warns allies",
    "Prime Minister Andy Burnham vowed to confront Vladimir Putin over Russia's invasion of Ukraine if Putin joins the G20 summit.",
  );
  expect(g20Cyber.titleHasForum).toBe(true);
  expect(g20Cyber.namedAnchors.has("g20")).toBe(false);
  expect(compareEventAnchors(g20Cyber, g20Burnham, 0.87, POLICY)).toEqual({
    status: "veto",
    reason: "uncorroborated_anchors",
  });

  // Bilateral partner clash: {china, uk} vs {china, france} vetoes even though Xi Jinping is shared.
  const xiUk = anchorsFor(
    "Xi urges China, Britain to deepen cooperation in finance, AI and new energy",
    "Chinese President Xi Jinping said Monday that China and Britain should deepen trade and investment ties.",
  );
  const xiFrance = anchorsFor(
    "Xi urges China, France to jointly address AI governance and climate change",
    "Chinese President Xi Jinping said Monday that China and France should cooperate on AI governance and climate change.",
  );
  const xiPlenary = anchorsFor(
    "Xi urges G20 members to drive global growth at Miami summit",
    "Chinese President Xi Jinping addressed the G20 Summit in Miami, urging major economies to revitalize global growth.",
  );
  expect([...xiUk.titlePolities].sort()).toEqual(["china", "uk"]);
  expect([...xiFrance.titlePolities].sort()).toEqual(["china", "france"]);
  expect(compareEventAnchors(xiUk, xiFrance, 0.89, POLICY)).toEqual({
    status: "veto",
    reason: "uncorroborated_anchors",
  });
  expect(compareEventAnchors(xiPlenary, xiUk, 0.88, POLICY)).toEqual({
    status: "veto",
    reason: "uncorroborated_anchors",
  });

  // Single-company hub spoke guard (<0.88): sharing only "nvidia" across >=2 disjoint specific entities vetoes.
  const superMicro = anchorsFor(
    "Super Micro ramps lobbying amid Nvidia chip-smuggling scrutiny",
    "Nvidia partner Super Micro Computer increased Washington lobbying spending with Ballard Partners.",
  );
  const lutnickSenate = anchorsFor(
    "Lutnick heads to Senate hearing defending chip export policy amid Nvidia China scandal",
    "Commerce Secretary Howard Lutnick will testify before the Senate Banking Committee over chip export controls.",
  );
  expect(compareEventAnchors(superMicro, lutnickSenate, 0.86, POLICY)).toEqual({
    status: "veto",
    reason: "uncorroborated_anchors",
  });

  // True bilateral pacts ({canada, india}) and hyphenated alphanumeric tags (T-37 vs T37) remain corroborated.
  const indCanA = anchorsFor(
    "Carney and Modi agree trade pact in Canada-India reset",
    "Canada and India completed negotiations on a bilateral trade reset.",
  );
  const indCanB = anchorsFor(
    "India and Canada agree sweeping trade pact",
    "Ottawa and New Delhi finalized terms on bilateral tariff reductions.",
  );
  expect(compareEventAnchors(indCanA, indCanB, 0.87, POLICY)).toEqual({
    status: "compatible",
    corroborated: true,
  });

  const tigerHyphen = anchorsFor(
    "Man-eating tiger captured after nine-day search",
    "A male Bengal tiger, T-37, was tranquilized early Sunday by Dr Sridhar.",
  );
  const tigerCompact = anchorsFor(
    "Chennai tiger T37 recaptured after eight-day search",
    "Forest officials recaptured conflict tiger T37 near Vandalur.",
  );
  expect(tigerHyphen.namedAnchors.has("t37")).toBe(true);
  expect(tigerHyphen.namedAnchors.has("man-eating")).toBe(false);
  expect(compareEventAnchors(tigerHyphen, tigerCompact, 0.86, POLICY)).toEqual({
    status: "compatible",
    corroborated: true,
  });
});

