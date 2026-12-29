import type { Session } from "@plane/domain/session";
import type { Work } from "./work";

const kinds = ["from", "to", "linked", "work", "mentioned"] as const;
type Kind = (typeof kinds)[number];
export type ChatLink = {
  thread: string;
  how: Exclude<Kind, "work">;
  at: string;
  words: string;
};
export type Connection = {
  thread: string;
  title: string;
  kind: Kind;
  why: string;
};

export function connectionsOf(chats: { session: Session; work: Work }[]) {
  const titles = new Map(
    chats.map(({ session, work }) => [session.threadId ?? "", work.title]),
  );
  const found = new Map<string, Map<string, Connection>>();
  const connect = (thread: string, other: string, kind: Kind, why: string) => {
    const title = titles.get(other);
    if (title === undefined || !titles.has(thread)) return;
    const own = found.get(thread) ?? new Map<string, Connection>();
    const old = own.get(other);
    if (!old || kinds.indexOf(kind) <= kinds.indexOf(old.kind))
      own.set(other, { thread: other, title, kind, why });
    found.set(thread, own);
  };
  const links = chats
    .flatMap(({ session, work }) =>
      work.chats.map((link) => ({ ...link, by: session.threadId ?? "" })),
    )
    .sort((a, b) => a.at.localeCompare(b.at));
  for (const { by, thread, how, words } of links) {
    connect(by, thread, how, words);
    connect(thread, by, opposite[how], words);
  }
  for (const [thread, others] of sharedWork(chats))
    for (const [other, labels] of others)
      connect(thread, other, "work", listed(labels));
  return (thread: string) =>
    [...(found.get(thread)?.values() ?? [])].sort(
      (a, b) =>
        kinds.indexOf(a.kind) - kinds.indexOf(b.kind) ||
        a.title.localeCompare(b.title),
    );
}

const opposite = {
  from: "to",
  to: "from",
  linked: "linked",
  mentioned: "mentioned",
} as const;

function sharedWork(chats: { session: Session; work: Work }[]) {
  const items = Map.groupBy(
    chats.flatMap(({ session, work }) =>
      work.links.map(({ url, label }) => ({
        url,
        label,
        thread: session.threadId ?? "",
      })),
    ),
    ({ url }) => url,
  );
  const shared = new Map<string, Map<string, Set<string>>>();
  for (const [url, uses] of items)
    for (const { thread, label } of url ? uses : [])
      for (const other of uses) {
        if (other.thread === thread) continue;
        const own = shared.get(thread) ?? new Map<string, Set<string>>();
        own.set(
          other.thread,
          (own.get(other.thread) ?? new Set<string>()).add(label),
        );
        shared.set(thread, own);
      }
  return shared;
}

function listed(labels: Set<string>) {
  const shown = [...labels].slice(0, 3).join(", ");
  return labels.size > 3 ? `${shown} and ${labels.size - 3} more` : shown;
}
