/** Preserve the raw Council prompt by deriving its turn markers from the pinned native template. */
import { stripsTurnMarker } from "./sanitize-canary";

const SYSTEM = "You are a probe.";
const USER = "Answer with the one word this shape allows.";
const REPLY = "The earlier reply.";
const FOLLOW_UP = "Answer once more.";

type Render = (request: Record<string, unknown>) => Promise<Record<string, unknown>>;

function locate(text: string, sentinels: readonly string[]): number[] {
  const offsets = sentinels.map(sentinel => {
    const offset = text.indexOf(sentinel);
    if (offset < 0 || offset !== text.lastIndexOf(sentinel)) {
      throw new Error("Native judge template did not retain one copy of each probe turn");
    }
    return offset;
  });
  if (offsets.some((offset, index) => index > 0 && offset <= offsets[index - 1]!)) {
    throw new Error("Native judge template changed the order of probe turns");
  }
  return offsets;
}

export async function deriveCouncilJudgePrompt(input: {
  render: Render; templateKwargs: Record<string, unknown>; thinkingKey: string | null; thinks: boolean;
}) {
  const twoTurns = [{ role: "system", content: SYSTEM }, { role: "user", content: USER }];
  async function probe(messages: typeof twoTurns, thinking: boolean) {
    const kwargs = input.thinkingKey === null
      ? input.templateKwargs
      : { ...input.templateKwargs, [input.thinkingKey]: thinking };
    const { prompt } = await input.render({
      messages,
      ...(Object.keys(kwargs).length === 0 ? {} : { chat_template_kwargs: kwargs }),
    });
    if (typeof prompt !== "string" || prompt === "") throw new Error("Native judge template returned no prompt");
    return prompt;
  }

  const plain = await probe(twoTurns, false);
  const thinking = input.thinkingKey === null ? plain : await probe(twoTurns, true);
  const history = await probe([
    { role: "user", content: USER },
    { role: "assistant", content: REPLY },
    { role: "user", content: FOLLOW_UP },
  ], false);
  const [historyUser, reply, follow] = locate(history, [USER, REPLY, FOLLOW_UP]) as [number, number, number];
  const userOpen = history.slice(0, historyUser);
  const seam = history.slice(reply + REPLY.length, follow);
  if (!userOpen || !seam.endsWith(userOpen) || seam === userOpen) {
    throw new Error("Native judge template has a preamble or inconsistent user turns");
  }
  const close = seam.slice(0, -userOpen.length);
  const historyEnd = history.slice(follow + FOLLOW_UP.length);
  if (!historyEnd.startsWith(close) || historyEnd === close) {
    throw new Error("Native judge template did not name a generation turn");
  }
  const replyOpen = historyEnd.slice(close.length);
  const [system, user] = locate(plain, [SYSTEM, USER]) as [number, number];
  const head = plain.slice(0, system);
  const between = plain.slice(system + SYSTEM.length, user);
  if (plain.slice(user + USER.length) !== historyEnd) {
    throw new Error("Native judge generation turn varies with the conversation length");
  }
  const ownTurn = between === close + userOpen;
  if (ownTurn
    ? head.split("system").length !== 2 || head.replace("system", "user") !== userOpen
    : head !== userOpen || !between || userOpen.split("user").length !== 2) {
    throw new Error("Native judge template uses unsupported role placement");
  }
  const [thoughtUser] = locate(thinking, [USER]) as [number];
  const thinkingEnd = thinking.slice(thoughtUser + USER.length);
  if (!thinkingEnd.startsWith(close) || thinkingEnd === close) {
    throw new Error("Native judge reasoning setting changes the end of a turn");
  }
  const thinkingOpen = thinkingEnd.slice(close.length);
  const markers = [ownTurn ? head : userOpen.replace("user", "system"), userOpen, close, replyOpen, thinkingOpen];
  if (!markers.every(stripsTurnMarker)) throw new Error("Native judge turn markers exceed the sanitizer boundary");
  const generation = input.thinks ? thinkingOpen : replyOpen;
  return (systemText: string, userText: string) => ownTurn
    ? head + systemText + close + userOpen + userText + close + generation
    : userOpen + systemText + between + userText + close + generation;
}
