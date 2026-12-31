import { withFlow, withSuggestions } from "./work/goals";
import type { Action, Session, Topic, MapResult } from "./session";

const fields = [
  "id",
  "parent",
  "question",
  "summary",
  "kind",
  "state",
  "stance",
  "next",
  "source",
  "importance",
] as const;
const editMarker = "[edit] ";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function required(value: string, name: string) {
  check(typeof value === "string" && value.trim(), `Missing ${name}`);
  return value.trim();
}

export function newTopic(
  id: string,
  parent: string | null,
  question: string,
): Topic {
  return {
    id,
    parent,
    question,
    summary: "",
    kind: "question",
    state: "open",
    stance: "proposed",
    next: "",
    source: "",
    importance: "normal",
  };
}

export function newSession(
  id: string,
  title: string,
  group: string,
  threadId?: string,
): Session {
  title = required(title, "title");
  check(typeof group === "string", "Invalid group");
  return {
    id,
    title,
    group: group.trim(),
    threadId: threadId === undefined ? null : required(threadId, "thread id"),
    revision: 0,
    focus: "root",
    topics: [newTopic("root", null, title)],
    history: [],
    busy: false,
    error: "",
  };
}

function validateTopic(t: Topic) {
  check(
    t &&
      typeof t === "object" &&
      !Array.isArray(t) &&
      Object.keys(t).length === fields.length &&
      fields.every(
        (k) =>
          Object.hasOwn(t, k) &&
          (typeof t[k] === "string" || (k === "parent" && t.parent === null)),
      ),
    "Invalid topic fields",
  );
  check(required(t.id, "topic id") === t.id, "Invalid topic id");
  required(t.question, "question");
  check(
    ["question", "idea", "term", "action"].includes(t.kind),
    "Invalid kind",
  );
  check(["open", "parked", "resolved"].includes(t.state), "Invalid state");
  check(
    ["proposed", "confirmed", "rejected"].includes(t.stance),
    "Invalid stance",
  );
  check(["normal", "high", "low"].includes(t.importance), "Invalid importance");
}

function validateTree(topics: Topic[]) {
  const byId = new Map(topics.map((t) => [t.id, t]));
  check(byId.size === topics.length, "Duplicate topic id");
  const root = topics[0]!;
  check(root.parent === null, "Root cannot move");

  const connected = new Set([root.id]);
  for (let current of topics) {
    const path = new Set<string>();
    while (!connected.has(current.id)) {
      check(!path.has(current.id), "Topic cycle");
      path.add(current.id);
      const parent =
        current.parent === null ? undefined : byId.get(current.parent);
      check(parent, "Unknown or missing parent");
      current = parent;
    }
    for (const id of path) connected.add(id);
  }
}

function find(s: Session, id: string) {
  const t = s.topics.find((t) => t.id === id);
  check(t, "Unknown topic");
  return t;
}

function log(
  at: string,
  s: Session,
  who: "user" | "agent",
  topic: string,
  text: string,
) {
  return [...s.history, { at, who, topic, text }];
}

const projectMark = "[project] ";
export function priorGroups(s: Session) {
  if (s.priorGroups) return s.priorGroups;
  const records = s.history.filter(
    (h) => h.who === "agent" && h.text.startsWith(projectMark),
  );
  return records.slice(1).flatMap(({ at, text }, i) => {
    const previous = records[i].text;
    return previous === text
      ? []
      : [{ until: at, group: previous.slice(projectMark.length) }];
  });
}

export function reassign(s: Session, group: string, at: string) {
  const before = priorGroups(s);
  return {
    group,
    priorGroups:
      group === s.group || (!s.group && !before.length)
        ? before
        : [...before, { until: at, group: s.group }],
  };
}

export function applyUser(
  event: { at: string; id: string },
  s: Session,
  a: Action,
): Session {
  const next = { ...s, revision: s.revision + 1 };
  switch (a.type) {
    case "agreeMeasures":
    case "reviseMeasures":
    case "goal":
    case "coverage":
    case "later":
    case "resume":
    case "answer":
    case "route":
      return withFlow(s, a, event.at);
    case "involvement":
      check(
        ["hands-on", "checkpoints", "blockers"].includes(a.value),
        "Invalid involvement",
      );
      return { ...next, involvement: a.value };
    case "group":
      check(typeof a.group === "string", "Invalid group");
      return { ...next, ...reassign(s, a.group.trim(), event.at) };
    case "focus":
      return { ...next, focus: find(s, a.id).id };
    case "ask": {
      find(s, a.id);
      const text = required(a.text, "question");

      return {
        ...next,
        history: log(
          event.at,
          s,
          "user",
          a.id,
          text.startsWith(editMarker) ? `[ask] ${text}` : text,
        ),
      };
    }
    case "add": {
      find(s, a.parent);
      const child = newTopic(
        event.id,
        a.parent,
        required(a.question, "question"),
      );
      return { ...next, topics: [...s.topics, child], focus: child.id };
    }
    case "edit": {
      const old = find(s, a.id);
      check(
        a.patch &&
          typeof a.patch === "object" &&
          !Array.isArray(a.patch) &&
          Object.keys(a.patch).length &&
          !Object.hasOwn(a.patch, "id"),
        "Invalid edit",
      );
      const edited = { ...old, ...a.patch };
      validateTopic(edited);
      const topics = s.topics.map((t) => (t === old ? edited : t));
      validateTree(topics);
      return {
        ...next,
        topics,
        routes: s.routes?.[a.id]?.attention
          ? { ...s.routes, [a.id]: { ...s.routes[a.id], attention: undefined } }
          : s.routes,
        history: log(
          event.at,
          s,
          "user",
          old.id,
          editMarker + JSON.stringify(a.patch),
        ),
      };
    }
    default:
      throw new Error("Unsupported user action");
  }
}

export function userEdits(s: Session) {
  return new Set(
    s.history
      .filter((h) => h.who === "user" && h.text.startsWith(editMarker))
      .map((h) => h.topic),
  );
}

export function applyAgent(
  at: string,
  s: Session,
  target: string,
  result: MapResult,
): Session {
  find(s, target);
  const answer = required(result.answer, "answer");
  check(Array.isArray(result.topics), "Invalid topics");
  const locked = userEdits(s);
  const merged = new Map(s.topics.map((t) => [t.id, t]));
  const seen = new Set<string>();
  for (const t of result.topics) {
    validateTopic(t);
    check(!seen.has(t.id), "Duplicate topic id");
    seen.add(t.id);
    check(t.stance === "proposed", "Agents can only propose topics");
    const old = merged.get(t.id);
    if (old) {
      if (s.routes && Object.hasOwn(s.routes, old.id))
        check(
          old.state === t.state &&
            old.parent === t.parent &&
            (!s.routes[old.id].attention ||
              (old.question === t.question && old.next === t.next)),
          "Cannot silently move or close a routed topic",
        );
      check(old.stance === "proposed", "Cannot change a human decision");
      check(
        !locked.has(t.id) || fields.every((k) => t[k] === old[k]),
        "Cannot overwrite a user edit",
      );
      check(
        old !== s.topics[0] || t.question === old.question,
        "Propose a reframe as a separate topic",
      );
    }
    merged.set(t.id, { ...t });
  }
  const topics = [...merged.values()];
  validateTree(topics);
  return withSuggestions(
    {
      ...s,
      topics,
      revision: s.revision + 1,
      history: log(at, s, "agent", target, answer),
    },
    result,
  );
}
