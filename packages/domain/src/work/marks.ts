import type { Requirement, Route, Session, Step, Topic } from "../session";
import { newSession, newTopic, reassign, userEdits } from "../topics";
import { assess } from "./attention";
import { appendDecision, type DecisionHistory } from "./decision-history";
export { decisionEntries } from "./decision-history";
import { inherited } from "./goals";
import { withSteps } from "./steps";

export type Mark =
  | {
      type: "open";
      id: string;
      question: string;
      under: string;
      detour: boolean;
    }
  | { type: "close"; id: string; outcome: string }
  | { type: "park"; id: string; until: string }
  | { type: "return"; id: string }
  | { type: "handoff"; id: string; bring: string; attention?: unknown }
  | { type: "assess"; id: string; attention: unknown }
  | {
      type: "revise";
      id: string;
      question: string;
      bring: string;
      attention?: unknown;
    }
  | { type: "withdraw"; id: string; reason: string }
  | { type: "delegate"; id: string; thread: string; bring: string }
  | { type: "project"; name: string }
  | { type: "goal"; goal: string }
  | { type: "want"; label: string }
  | {
      type: "decision";
      decision: string;
      title: string;
      entries: DecisionHistory["entries"];
    }
  | { type: "check"; number: number; check: Checked }
  | { type: "steps"; steps: Step[] };
type Checked = NonNullable<Requirement["check"]>;
export type Moment = { at: string; heard: string | null };
export class Refusal extends Error {}

export function start(
  id: string,
  thread: string,
  question: string,
  at: string,
): Session {
  const s = newSession(id, said(question), "", thread);
  return {
    ...s,
    history: [{ at, who: "agent", topic: s.focus, text: `[open] ${s.title}` }],
  };
}

export function mark(s: Session, m: Mark, now: Moment): Session {
  switch (m.type) {
    case "open":
      return open(s, m, now);
    case "close": {
      const outcome = said(m.outcome);
      const unmet = unmetUnder(s, m.id);
      if (unmet.length)
        throw new Refusal(
          `The user still lacks requests ${unmet.join(", ")} here. Park ${m.id}, or check them first.`,
        );
      return settle(s, m.id, "resolved", `[close] ${outcome}`, "", now);
    }
    case "park": {
      const until = said(m.until);
      return settle(s, m.id, "parked", `[park] ${until}`, until, now);
    }
    case "return":
      return reopen(s, m.id, now);
    case "assess": {
      const topic = branch(s, m.id);
      const route = inherited(s, topic);
      if (route.owner === "user") requireAgentHandoff(s, topic);
      else requireUnedited(s, topic);
      const attention = assess(m.attention, route, now.at);
      return save(s, now, {
        topic,
        text: `[assess] ${attention.level}: ${attention.recommendation}`,
        route: {
          attention,
          ...(route.owner === "user" ? { asked: askedAt(s, topic) } : {}),
        },
      });
    }
    case "handoff": {
      const topic = branch(s, m.id);
      if (s.routes?.[topic.id]?.owner === "user") requireAgentHandoff(s, topic);
      else requireUnedited(s, topic);
      const route: Route = {
        ...inherited(s, topic),
        owner: "user",
        asked: now.at,
        attention: undefined,
      };
      if (m.attention !== undefined)
        route.attention = assess(m.attention, route, now.at);
      return save(s, now, {
        topic: { ...topic, next: said(m.bring) },
        text: `[handoff] user: ${said(m.bring)}`,
        route,
      });
    }
    case "revise":
    case "withdraw": {
      const topic = branch(s, m.id);
      const route = s.routes?.[m.id];
      if (route?.owner !== "user")
        throw new Refusal(`${m.id} is not waiting for the user.`);
      requireAgentHandoff(s, topic);
      if (m.type === "withdraw") {
        const reason = said(m.reason);
        return save(s, now, {
          topic: { ...topic, next: "" },
          text: `[withdraw] ${reason}`,
          route: { owner: "agent" },
        });
      }
      const question = said(m.question);
      const next = said(m.bring);
      if (
        s.topics.some(
          (t) =>
            t.id !== m.id &&
            t.question.toLowerCase() === question.toLowerCase(),
        )
      )
        throw new Refusal("Another topic already has that question.");
      return save(s, now, {
        topic: { ...topic, question, next },
        text: `[revise] ${question} ${next}`,
        route: {
          asked: askedAt(s, topic),
          attention:
            m.attention === undefined
              ? undefined
              : assess(m.attention, route, now.at),
        },
      });
    }
    case "delegate": {
      const topic = answered(s, branch(s, m.id), now);
      const next = save(s, now, {
        topic: { ...topic, next: said(m.bring) },
        text: `[handoff] ${m.thread}: ${said(m.bring)}`,
        route: { owner: "agent" },
      });
      const control = s.control ?? { mode: "open", signals: [], owners: {} };
      return {
        ...next,
        focus: s.focus === topic.id ? above(s, topic).id : s.focus,
        control: {
          ...control,
          owners: { ...control.owners, [topic.id]: [m.thread] },
        },
      };
    }
    case "project": {
      const name = said(m.name);
      const topic = find(s, s.focus);
      return {
        ...save(s, now, { topic, text: `[project] ${name}` }),
        ...reassign(s, name, now.at),
      };
    }
    case "goal": {
      const goal = said(m.goal);
      const topic = { ...s.topics[0], question: goal };
      return {
        ...save(s, now, { topic, text: `[goal] ${goal}` }),
        title: goal,
      };
    }
    case "decision": {
      if (s.control && s.control.mode !== "open")
        throw new Refusal("This path is paused.");
      const before = s.decisionHistory ?? [];
      const decisionHistory = appendDecision(
        before,
        m.decision,
        m.title,
        m.entries,
      );
      if (before === decisionHistory) return s;
      return { ...s, decisionHistory, revision: s.revision + 1 };
    }
    case "want":
      return want(s, m, now);
    case "check":
      return check(s, m);
    case "steps":
      return withSteps(s, m.steps);
  }
}

function trail(s: Session, id: string): Topic[] {
  const topic = find(s, id);
  return [topic, ...(topic.parent ? trail(s, topic.parent) : [])];
}

function open(s: Session, m: Extract<Mark, { type: "open" }>, now: Moment) {
  if (!/^[a-z0-9-]{1,60}$/.test(m.id))
    throw new Refusal("Use a short id such as pick-a-hose.");
  const question = said(m.question);
  const under = find(s, m.under);
  if (under.state !== "open")
    throw new Refusal(`${under.id} is ${under.state}. Return to it first.`);
  const same = s.topics.find(
    (t) => t.id === m.id || t.question.toLowerCase() === question.toLowerCase(),
  );
  if (same) throw new Refusal(`Already saved as ${same.id}. Return to it.`);
  const topic = newTopic(m.id, under.id, question);
  const scope = m.detour ? "outside" : inherited(s, under).scope;
  return {
    ...save({ ...s, topics: [...s.topics, topic] }, now, {
      topic,
      text: `[open] ${question}`,
      route: { scope, owner: "agent" },
    }),
    focus: topic.id,
  };
}

function requireUnedited(s: Session, topic: Topic) {
  if (
    topic.stance !== "proposed" ||
    [s.brief, ...(s.decisionQueue ?? [])].some(
      (card) =>
        card?.nextTicket === topic.id ||
        card?.request?.together.includes(topic.id),
    )
  )
    throw new Refusal("Cannot change a decision.");
  if (userEdits(s).has(topic.id))
    throw new Refusal("Cannot overwrite a user edit.");
}
function requireAgentHandoff(s: Session, topic: Topic) {
  requireUnedited(s, topic);
  const history = s.history.filter((h) => h.topic === topic.id);
  const origin = history.findLast((h) => h.text.startsWith("[handoff] "));
  if (
    history.some((h) => h.who === "user") ||
    origin?.who !== "agent" ||
    !origin.text.startsWith("[handoff] user: ")
  )
    throw new Refusal("Can only correct an agent handoff.");
}

function settle(
  s: Session,
  id: string,
  state: "resolved" | "parked",
  text: string,
  revisit: string,
  now: Moment,
) {
  const topic = answered(s, branch(s, id), now);
  const below = s.topics.filter(
    (t) => t !== topic && t.state === "open" && trail(s, t.id).includes(topic),
  );
  if (below.length)
    throw new Refusal(
      `Still open under ${id}: ${below.map((t) => t.id).join(", ")}. Settle each first.`,
    );
  const next = save(s, now, {
    topic: { ...topic, state },
    text,
    route: { owner: "none", revisit },
  });
  return s.focus === id ? { ...next, focus: above(s, topic).id } : next;
}

function reopen(s: Session, id: string, now: Moment): Session {
  const settled = trail(s, id).filter((t) => t.state !== "open");
  const opened = settled.reduce(
    (path, topic) =>
      save(path, now, {
        topic: { ...topic, state: "open" },
        text: "[return] Opened again.",
        route: { owner: "agent" },
      }),
    s,
  );
  const topic = find(s, id);
  const next = settled.length
    ? opened
    : save(s, now, {
        topic,
        text: "[return]",
        ...(s.routes?.[id]?.owner === "user" &&
        !s.routes[id].attention &&
        !waits(s, topic, now)
          ? { route: { owner: "agent" } }
          : {}),
      });
  return { ...next, revision: s.revision + 1, focus: id };
}

function unmetUnder(s: Session, id: string) {
  return (s.requirements ?? []).flatMap((r, i) =>
    r.topic === id && ["partly", "missing"].includes(r.check?.state ?? "")
      ? [i + 1]
      : [],
  );
}

function want(s: Session, m: Extract<Mark, { type: "want" }>, now: Moment) {
  if (s.agreedAt)
    throw new Refusal("The user agreed on this list. Only they can extend it.");
  const label = said(m.label);
  const rows = s.requirements ?? [];
  const same = rows.findIndex(
    (r) => r.label.toLowerCase() === label.toLowerCase(),
  );
  if (same >= 0) throw new Refusal(`Already on the list as ${same + 1}.`);
  const row = { label, source: now.heard ?? "", topic: s.focus };
  return { ...s, revision: s.revision + 1, requirements: [...rows, row] };
}

function check(s: Session, m: Extract<Mark, { type: "check" }>): Session {
  const rows = s.requirements ?? [];
  const row = rows[m.number - 1];
  if (!row)
    throw new Refusal(`No request ${m.number}. The list has ${rows.length}.`);
  const checked = { ...row, check: { ...m.check, note: said(m.check.note) } };
  return {
    ...s,
    revision: s.revision + 1,
    requirements: rows.map((r) => (r === row ? checked : r)),
  };
}

function save(
  s: Session,
  now: Moment,
  change: { topic: Topic; text: string; route?: Partial<Route> },
): Session {
  const { topic, text, route } = change;
  return {
    ...s,
    revision: s.revision + 1,
    topics: s.topics.map((t) => (t.id === topic.id ? topic : t)),
    routes: route
      ? {
          ...s.routes,
          [topic.id]: {
            ...inherited(s, topic),
            attention: undefined,
            ...route,
          },
        }
      : s.routes,
    history: [
      ...s.history,
      { at: now.at, who: "agent", topic: topic.id, text },
    ],
  };
}

const askedAt = (s: Session, topic: Topic) =>
  s.routes?.[topic.id]?.asked ??
  s.history.findLast((h) => h.topic === topic.id)?.at ??
  "";

function waits(s: Session, topic: Topic, now: Moment) {
  return (
    s.routes?.[topic.id]?.owner === "user" &&
    (now.heard ?? "") <= askedAt(s, topic)
  );
}

function answered(s: Session, topic: Topic, now: Moment) {
  if (waits(s, topic, now))
    throw new Refusal(
      `${topic.id} waits for the user, who has not replied yet.`,
    );
  return topic;
}

function branch(s: Session, id: string) {
  const topic = find(s, id);
  if (!topic.parent)
    throw new Refusal("The main question belongs to the user. Leave it open.");
  if (topic.state !== "open")
    throw new Refusal(`${id} is ${topic.state}. Return to it first.`);
  return topic;
}

function above(s: Session, topic: Topic) {
  const [, ...parents] = trail(s, topic.id);
  return parents.find((t) => t.state === "open") ?? s.topics[0];
}

function find(s: Session, id: string) {
  const topic = s.topics.find((t) => t.id === id);
  if (topic) return topic;
  const ids = s.topics.filter((t) => t.state === "open").map((t) => t.id);
  throw new Refusal(`Unknown topic: ${id}. Open: ${ids.join(", ")}`);
}

function said(value: string) {
  const text = value.trim();
  if (!text || text.length > 500)
    throw new Refusal("Say it in 1 to 500 characters.");
  return text;
}
