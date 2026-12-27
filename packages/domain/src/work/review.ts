import type { Session } from "../session";
import { inherited } from "./goals";
import { openBelow } from "./marks";

export type Heard = { id: string; at: string; count: number };
export type Handoff = { id: string; title: string; ended: string | null };
export type Gap = { key: string; line: string };

export function unowned(s: Session) {
  return s.topics.filter(
    (t) =>
      t !== s.topics[0] &&
      t.state === "open" &&
      inherited(s, t).owner === "none" &&
      !openBelow(s, t.id).length,
  );
}

export function returned(s: Session, work: Handoff[]) {
  return s.topics.flatMap((t) => {
    if (t.state !== "open") return [];
    const last =
      s.history.findLast((h) => h.topic === t.id && h.who === "agent")?.at ??
      "";
    return (s.control?.owners[t.id] ?? []).flatMap((id) => {
      const run = work.find((w) => w.id === id);
      return id !== s.threadId && run?.ended && run.ended > last
        ? [{ topic: t.id, id, title: run.title, ended: run.ended }]
        : [];
    });
  });
}

export function unstarted(heard: Heard | null): Gap[] {
  return heard && heard.count > 1
    ? [
        {
          key: "start",
          line: 'This conversation has no path yet. Start it: plane open "the main question the user came with". If it belongs to a project, add --project "Name / part". If the current topic is different, open it too.',
        },
      ]
    : [];
}

export function gaps(s: Session, heard: Heard | null, work: Handoff[]): Gap[] {
  const now = s.topics.find((t) => t.id === s.focus) ?? s.topics[0];
  const marked = s.history.some(
    (h) => h.who === "agent" && h.at >= (heard?.at ?? ""),
  );
  return [
    ...(heard && !marked
      ? [
          {
            key: `turn:${heard.id}`,
            line: `Nothing was marked since the user's last message. The path still says "${now.question}" (${now.id}). Changed topic? Mark it. Does your last reply leave something for the user to do or decide? plane handoff ID user "what". Otherwise, same topic? plane stay`,
          },
        ]
      : []),
    ...returned(s, work).map((w) => ({
      key: `back:${w.topic}:${w.id}:${w.ended}`,
      line: `${w.topic}: "${w.title}" finished. Used it? plane close ${w.topic} "what you took from it". Not needed or not yet? Close or park it and say why.`,
    })),
    ...unowned(s).map((t) => ({
      key: `owner:${t.id}`,
      line: `${t.id}: "${t.question}" is open and has no owner. Return to it, hand it off, park it or close it.`,
    })),
  ];
}
