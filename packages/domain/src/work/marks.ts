import type { Route, Session, Topic } from "../session";
import { newTopic } from "../topics";
import { inherited } from "./goals";

export type Mark =
  | {
      type: "open";
      question: string;
      under?: string;
      detour?: boolean;
      project?: string;
    }
  | { type: "project"; name: string }
  | { type: "close"; id?: string; outcome: string; all?: boolean }
  | { type: "park"; id?: string; until: string; all?: boolean }
  | { type: "return"; id?: string }
  | { type: "handoff"; id?: string; to: string; bring: string }
  | { type: "stay" };
export type Moment = {
  at: string;
  lastHeard?: string | null;
  running?: string[];
};

const said = (value: string, name: string) => {
  const text = value.trim();
  if (!text || text.length > 500)
    throw Error(`Write ${name} in up to 500 characters.`);
  return text;
};
function find(s: Session, id: string) {
  const topic = s.topics.find((t) => t.id === id);
  if (!topic)
    throw Error(
      `Unknown topic: ${id}. Open: ${openBelow(s, s.topics[0].id)
        .map((t) => t.id)
        .join(", ")}`,
    );
  return topic;
}
export function trail(s: Session, id: string): Topic[] {
  const topic = s.topics.find((t) => t.id === id);
  return topic ? [topic, ...(topic.parent ? trail(s, topic.parent) : [])] : [];
}
export function openBelow(s: Session, id: string) {
  return s.topics.filter(
    (t) =>
      t.id !== id &&
      t.state === "open" &&
      trail(s, t.id).some((above) => above.id === id),
  );
}
function wayBack(s: Session, id: string) {
  const [, ...above] = trail(s, id);
  return above.find((t) => t.state === "open") ?? s.topics[0];
}
function slug(s: Session, question: string) {
  const base =
    question
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(" ")
      .slice(0, 4)
      .join("-") || "topic";
  let id = base;
  for (let n = 2; s.topics.some((t) => t.id === id); n++) id = `${base}-${n}`;
  return id;
}
function parkedByUser(s: Session, topic: Topic) {
  const last = s.history.findLast(
    (h) =>
      h.topic === topic.id &&
      (h.who === "agent"
        ? h.text.startsWith("[park] ")
        : /^Revisit: |^\[edit\] .*"state":"parked"/.test(h.text)),
  );
  return topic.state === "parked" && last?.who === "user";
}

export function mark(s: Session, m: Mark, now: Moment): Session {
  const root = s.topics[0];
  function save(
    changes: {
      id: string;
      text: string;
      topic?: Partial<Topic>;
      route?: Partial<Route>;
    }[],
    focus: string,
    owners = s.control?.owners,
  ): Session {
    const by = new Map(changes.map((c) => [c.id, c.topic]));
    const routes = Object.fromEntries([
      ...Object.entries(s.routes ?? {}),
      ...changes.flatMap(({ id, route }) =>
        route ? [[id, { ...inherited(s, find(s, id)), ...route }]] : [],
      ),
    ]);
    return {
      ...s,
      focus,
      routes,
      ...(owners
        ? { control: { mode: "open", signals: [], ...s.control, owners } }
        : {}),
      topics: s.topics.map((t) => ({ ...t, ...by.get(t.id) })),
      revision: s.revision + 1,
      history: [
        ...s.history,
        ...changes.map(({ id, text }) => ({
          at: now.at,
          who: "agent" as const,
          topic: id,
          text,
        })),
      ],
    };
  }
  switch (m.type) {
    case "open": {
      const question = said(m.question, "the question");
      const under = find(s, m.under ?? s.focus);
      if (under.state !== "open")
        throw Error(`${under.id} is ${under.state}. Return to it first.`);
      const same = s.topics.find(
        (t) => t.question.toLowerCase() === question.toLowerCase(),
      );
      if (same) throw Error(`Already saved. Use: plane return ${same.id}`);
      const child = newTopic(slug(s, question), under.id, question);
      const scope = m.detour ? "outside" : inherited(s, under).scope;
      s = { ...s, topics: [...s.topics, child] };
      return save(
        [
          {
            id: child.id,
            text: `[open] ${question}`,
            route: { scope, owner: "agent" },
          },
        ],
        child.id,
      );
    }
    case "close":
    case "park": {
      const topic = find(s, m.id ?? s.focus);
      if (topic === root)
        throw Error("The main question belongs to the user. Leave it open.");
      if (parkedByUser(s, topic))
        throw Error(`The user parked ${topic.id}. Ask before changing it.`);
      const closing = m.type === "close";
      const reason = closing
        ? said(m.outcome, "how it ended")
        : said(m.until, "what would bring it back");
      if (topic.state === (closing ? "resolved" : "parked"))
        throw Error(`${topic.id} is already ${topic.state}.`);
      const below = openBelow(s, topic.id);
      if (below.length && !m.all)
        throw Error(
          `Still open under it: ${below.map((t) => t.id).join(", ")}. Settle each, or add --all.`,
        );
      const held = below.filter((t) => s.routes?.[t.id]?.owner === "user");
      if (held.length)
        throw Error(
          `Still waiting for the user: ${held.map((t) => `${t.id} (${t.next})`).join(", ")}. Leave ${topic.id} open, or settle these by name once the user has done it.`,
        );
      const ids = [...below.map((t) => t.id), topic.id];
      if (closing)
        for (const id of ids) {
          if (s.control?.owners[id]?.some((x) => now.running?.includes(x)))
            throw Error(
              `Work handed off from ${id} is still running. Wait or park it.`,
            );
          const asked = s.history.findLast(
            (h) => h.topic === id && h.text.startsWith("[handoff] user"),
          );
          if (
            s.routes?.[id]?.owner === "user" &&
            asked &&
            (now.lastHeard ?? "") <= asked.at
          )
            throw Error(`${id} waits for the user, who has not replied yet.`);
        }
      return save(
        ids.map((id) => ({
          id,
          text: `[${m.type}] ${reason}`,
          topic: { state: closing ? "resolved" : "parked" },
          route: { owner: "none", ...(closing ? {} : { revisit: reason }) },
        })),
        ids.includes(s.focus) ? wayBack(s, topic.id).id : s.focus,
      );
    }
    case "return": {
      const topic = m.id === undefined ? wayBack(s, s.focus) : find(s, m.id);
      if (m.id === undefined && s.focus === root.id)
        throw Error("Already on the main question.");
      if (parkedByUser(s, topic))
        throw Error(`The user parked ${topic.id}. Ask before reopening it.`);
      const owner = inherited(s, topic).owner;
      return save(
        [
          {
            id: topic.id,
            text:
              topic.state === "open" ? "[return]" : "[return] Opened again.",
            topic: { state: "open" },
            ...(topic === root
              ? {}
              : { route: { owner: owner === "none" ? "agent" : owner } }),
          },
        ],
        topic.id,
      );
    }
    case "handoff": {
      const topic = find(s, m.id ?? s.focus);
      const bring = said(m.bring, "what to bring back");
      if (topic === root || topic.state !== "open")
        throw Error("Hand off an open topic, not the main question.");
      const person = m.to === "user";
      return save(
        [
          {
            id: topic.id,
            text: `[handoff] ${m.to}: ${bring}`,
            topic: { next: bring },
            route: { owner: person ? "user" : "agent" },
          },
        ],
        !person && s.focus === topic.id ? wayBack(s, topic.id).id : s.focus,
        person
          ? s.control?.owners
          : { ...s.control?.owners, [topic.id]: [m.to] },
      );
    }
    case "project":
      return {
        ...save([{ id: s.focus, text: `[project] ${m.name}` }], s.focus),
        group: said(m.name, "the project"),
      };
    case "stay":
      return save([{ id: s.focus, text: "[stay]" }], s.focus);
  }
}
