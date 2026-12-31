import {
  ownCandidates,
  relatedIn,
  relatedPrompt,
  relatedSchema,
  type Candidate,
} from "@plane/application/related";
import { smallModel } from "./adapters/codex";
import { askToRead } from "./adapters/permit";
import { records, type Offer } from "./adapters/records";
import { reads } from "./adapters/sources";
import { openStore, sqliteSessions } from "./adapters/sqlite";
import { lastSaid } from "./adapters/t3/runs";
import { workKeeper } from "./work";

const room = 4_000;

export async function relatedTo(thread: string, words: string) {
  const { offers, mayRead, hidden } = records();
  if (!mayRead)
    throw Error("Related work is not set up on this computer. Continue.");
  const db = openStore();
  const work = workKeeper(db);
  const chats = sqliteSessions(db)
    .sessions()
    .flatMap((session) => {
      const found = work.of(session);
      return found ? [{ session, work: found }] : [];
    });
  const own = chats.find(({ session }) => session.threadId === thread);
  const said = lastSaid(thread);
  const request = [
    ...(words ? [`The agent plans: ${words}`] : []),
    ...(own ? [`The chat is about: ${own.session.topics[0].question}`] : []),
    ...(said ? [`The user said last: ${said.slice(0, room)}`] : []),
  ].join("\n");
  const problems: string[] = [];
  const [offered] = await Promise.all([
    Promise.all(
      offers.map((offer) =>
        listed(offer, words || said).catch((e: unknown) => {
          problems.push(`${offer.kind}: ${String(e)}`);
          return [];
        }),
      ),
    ),
    own ? null : askToRead(thread),
  ]);
  const isOpen = ({ text, where }: Candidate) =>
    !hidden.some((name) =>
      `${text} ${where}`.toLowerCase().includes(name.toLowerCase()),
    );
  const candidates = [
    ...ownCandidates(chats, thread),
    ...offered.flat(),
  ].filter(isOpen);
  const answer = await smallModel(
    relatedPrompt(request, candidates),
    relatedSchema,
  );
  return {
    related: relatedIn(answer, candidates),
    searched: candidates.length,
    problems,
  };
}

async function listed({ kind, list }: Offer, request: string) {
  return (await reads(list, request)).split("\n").flatMap((line) => {
    const [said, where = ""] = line.split("\t");
    const text = said.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
    return text.trim() ? [{ kind, text, where }] : [];
  });
}
