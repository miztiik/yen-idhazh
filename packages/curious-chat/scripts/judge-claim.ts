/** What verdict does a one-figure claim get from the verifier's scores? The docs page's short form of check-answer.ts. */
import type { BrowserChatSettings } from "../src/declare-chat-config";

export interface StoryScores {
  entail: number;
  contradict: number;
  /** The story states every figure the claim states. */
  reports: boolean;
}

export function judgeClaim(stories: readonly StoryScores[], settings: BrowserChatSettings["verify"]) {
  const supporting = stories.map((_, at) => at + 1)
    .filter(n => stories[n - 1]!.entail >= settings.entail_min)
    .sort((a, b) => stories[b - 1]!.entail - stories[a - 1]!.entail);
  const disputes = stories.map((story, at) =>
    ({ story: at + 1, disputes: story.reports && story.contradict >= settings.contradict_min
      && story.contradict > story.entail }))
    .filter(one => one.disputes).map(one => one.story);
  const strongest = supporting.length > 0 ? stories[supporting[0]! - 1]!.entail : 0;
  const supported = supporting.length > 0 && supporting.some(n => stories[n - 1]!.reports)
    && (disputes.length === 0 || strongest >= settings.strong_entail_min);
  const verdict = supported ? "supported" : disputes.length > 0 ? "contradicted" : "unconfirmed";
  return { verdict, supporting, disputes };
}
