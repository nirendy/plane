import type { Session, Topic } from "@plane/domain/session";
import { quickAnswers } from "./answers";
import type { Connection } from "./connections";
import { projectsOf, stepsView, type Work } from "./work";

type Branch = Pick<Topic, "id" | "question"> & {
  depth: number;
  state: Topic["state"] | "waits";
  now: boolean;
  note: string;
  since: string;
};

const nothing: Work = { title: "", links: [], uses: [], chats: [] };
const settled = /^\[(?:close|park)\] /;

export function pathView(
  s: Session,
  work: Work = nothing,
  connections: Connection[] = [],
) {
  const [root] = s.topics;
  return {
    revision: s.revision,
    question: root.question,
    topics: below(s, root).flatMap((t) =>
      branch(s, t, work, s.routes?.[t.id]?.scope === "outside" ? 1 : 0),
    ),
    wanted: (s.requirements ?? []).map(({ label, topic, check }) => ({
      label,
      topic,
      state: check?.state ?? "unchecked",
      note: check?.note ?? "",
    })),
    projects: projectsOf(s, work),
    connections,
    ...(s.steps ? { steps: stepsView(s, work) } : {}),
  };
}

export const waitingView = (s: Session, work: Work = nothing) =>
  s.topics.flatMap((t) => {
    const request = waiting(s, t, work);
    if (!s.threadId || !request) return [];
    return [
      {
        thread: s.threadId,
        project: s.group,
        goal: s.topics[0].question,
        topic: t.id,
        question: t.question,
        request,
        answers: quickAnswers(request),
        asked:
          s.routes?.[t.id]?.asked ??
          s.history.findLast((h) => h.topic === t.id)?.at ??
          "",
      },
    ];
  });

function waiting(s: Session, t: Topic, work: Work) {
  if (t.state !== "open" || s.routes?.[t.id]?.owner !== "user") return "";
  return t.next ? outstanding(t.next, work.links) : t.question;
}

const merge =
  /^(?:Review the ([\w .-]+) PR\.\s+|Review and )?Merge ((?:[\w.-]+\/)?[\w.-]+) #(\d+)\.(?:\s+|$)/i;
const pull = /^https?:\/\/[^/]+\/([\w.-]+)\/([\w.-]+)\/pulls?\/(\d+)\/?$/i;

function outstanding(request: string, links: Work["links"]) {
  const actions = merges(request, links);
  if (!actions.some((a) => a.done)) return request;
  return actions.some((a) => !a.merge)
    ? actions.map((a) => a.text).join(" ")
    : actions
        .filter((a) => !a.done)
        .map((a) => a.text)
        .join(" ");
}

export function represented(request: string, work: Work) {
  return merges(request, work.links).every((a) => a.linked);
}

function merges(request: string, links: Work["links"]) {
  const actions = [];
  let rest = request;
  for (let m; (m = merge.exec(rest)); rest = rest.slice(m[0].length)) {
    const state = linkedState(m, links);
    const done = state === "merged" || state === "closed";
    const text = done
      ? `${m[2]} #${m[3]} ${state === "closed" ? "closed without merging" : "merged"}.`
      : m[0].trim();
    actions.push({ merge: true, linked: !!state, done, text });
  }
  if (rest)
    actions.push({ merge: false, linked: false, done: false, text: rest });
  return actions;
}

function linkedState(
  [, review, name, number]: RegExpExecArray,
  links: Work["links"],
) {
  const repo = name.toLowerCase();
  if (review && review.toLowerCase().replaceAll(" ", "-") !== repo) return;
  const found = links.filter((link) => {
    const id = link.kind === "pr" && link.url && pull.exec(link.url);
    return (
      id &&
      id[3] === number &&
      [id[2], `${id[1]}/${id[2]}`].some((n) => n.toLowerCase() === repo)
    );
  });
  return found.length === 1 ? found[0].state : undefined;
}

const below = (s: Session, topic: Topic) =>
  s.topics.filter((t) => t.parent === topic.id);

function branch(s: Session, topic: Topic, work: Work, depth: number): Branch[] {
  const said = s.history.filter((h) => h.topic === topic.id);
  const waits = waiting(s, topic, work);
  return [
    {
      id: topic.id,
      question: topic.question,
      depth,
      state: waits ? "waits" : topic.state,
      now: topic.state === "open" && topic.id === s.focus,
      note:
        waits ||
        (said
          .findLast((h) => settled.test(h.text))
          ?.text.replace(settled, "") ??
          ""),
      since: said[0]?.at ?? "",
    },
    ...below(s, topic).flatMap((t) => branch(s, t, work, depth + 1)),
  ];
}
