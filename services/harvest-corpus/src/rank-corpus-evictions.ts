/** Find the weakest original article in the allowed length buckets, using one ordered list per publisher and bucket. */
import type { RollingCorpusRow } from "./declare-rolling-corpus";

type Publisher = RollingCorpusRow["publisher_id"];
type Resident = { row: RollingCorpusRow; order: number };
type ScoreGroup = { base: number; residents: Resident[]; first: number };
type Pick = { resident: Resident; priority: number; penalty: number };
type Ranking = { publisher: Publisher; band: number; scores: ScoreGroup[]; first: number; cached?: Pick };

export function rankCorpusEvictions(input: {
  originals: ReadonlySet<RollingCorpusRow>;
  members: ReadonlySet<RollingCorpusRow>;
  basePriority: (row: RollingCorpusRow) => number;
  publisherPenalty: (publisher: Publisher) => number;
  bandOf: (row: RollingCorpusRow) => number;
  signal: AbortSignal;
}): (allowed: (band: number) => boolean) => RollingCorpusRow | undefined {
  const { originals, members, basePriority, publisherPenalty, bandOf, signal } = input;
  const bands = new Map<number, Map<Publisher, Map<number, Resident[]>>>();
  let order = 0;
  for (const row of members) {
    signal.throwIfAborted();
    if (!originals.has(row)) continue;
    const band = bandOf(row);
    let publishers = bands.get(band);
    if (publishers === undefined) bands.set(band, publishers = new Map());
    let scores = publishers.get(row.publisher_id);
    if (scores === undefined) publishers.set(row.publisher_id, scores = new Map());
    const base = basePriority(row);
    let group = scores.get(base);
    if (group === undefined) scores.set(base, group = []);
    group.push({ row, order: order++ });
  }
  const rankings: Ranking[] = [];
  for (const [band, publishers] of bands) {
    for (const [publisher, groups] of publishers) {
      const scores = [...groups].map(([base, residents]) => ({ base, residents, first: 0 }));
      scores.sort((a, b) => a.base - b.base);
      rankings.push({ publisher, band, scores, first: 0 });
    }
  }

  function pickRanked(ranking: Ranking, penalty: number): Pick | undefined {
    const cached = ranking.cached;
    if (cached?.penalty === penalty && members.has(cached.resident.row)) return cached;
    let pick: Pick | undefined;
    for (let index = ranking.first; index < ranking.scores.length; index++) {
      const group = ranking.scores[index]!;
      const priority = group.base - penalty;
      // Subtracting the same penalty can round distinct base scores to the same priority.
      if (pick !== undefined && priority > pick.priority) break;
      let resident = group.residents[group.first];
      while (resident !== undefined && !members.has(resident.row)) resident = group.residents[++group.first];
      if (resident === undefined) {
        if (index === ranking.first) ranking.first++;
      } else if (pick === undefined || resident.order < pick.resident.order) {
        pick = { resident, priority, penalty };
      }
    }
    if (pick === undefined) delete ranking.cached;
    else ranking.cached = pick;
    return pick;
  }

  return allowed => {
    let weakest: Pick | undefined;
    for (const ranking of rankings) {
      if (!allowed(ranking.band)) continue;
      const pick = pickRanked(ranking, publisherPenalty(ranking.publisher));
      if (pick !== undefined && (weakest === undefined || pick.priority < weakest.priority
        || (pick.priority === weakest.priority && pick.resident.order < weakest.resident.order))) {
        weakest = pick;
      }
    }
    return weakest?.resident.row;
  };
}
