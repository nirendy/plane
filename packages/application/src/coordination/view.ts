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
  requests(s, work).map(({ ticket }) => ticket);

export const requests = (s: Session, work: Work) =>
  s.topics.flatMap((t) => {
    const action = waiting(s, t, work);
    if (!s.threadId || !action?.request) return [];
    const { request, pulls } = action;
    return [
      {
        pulls,
        ticket: {
          thread: s.threadId,
          project: s.group,
          goal: s.topics[0].question,
          topic: t.id,
          question: t.question,
          request,
          answers: t.next ? quickAnswers(request, action.confirmed) : [],
          asked:
            s.routes?.[t.id]?.asked ??
            s.history.findLast((h) => h.topic === t.id)?.at ??
            "",
        },
      },
    ];
  });

function waiting(s: Session, t: Topic, work: Work) {
  if (t.state !== "open" || s.routes?.[t.id]?.owner !== "user") return;
  return t.next
    ? outstanding(t.next, work.links)
    : { request: t.question, pulls: [], confirmed: false };
}

const merge =
  /^(?:Review the ([\w .-]+) PR\.\s+|Review and )?Merge ((?:[\w.-]+\/)?[\w.-]+) (?:#|pull request )(\d+)(?:\.(?:\s+|$)|\s*$)/i;
const pull = /^https?:\/\/[^/]+\/([\w.-]+)\/([\w.-]+)\/pulls?\/(\d+)\/?$/i;

function outstanding(request: string, links: Work["links"]) {
  const actions = [];
  let rest = request;
  for (let m; (m = merge.exec(rest)); rest = rest.slice(m[0].length)) {
    const link = linkedPull(m, links);
    const state = link?.state;
    const status =
      state === "merged"
        ? "merged"
        : state === "closed"
          ? "closed without merging"
          : link?.ready === false
            ? "is not ready to merge"
            : "";
    const text = status ? `${m[2]} #${m[3]} ${status}.` : m[0].trim();
    actions.push({ link, status, text });
  }
  const pending = actions.filter((a) => !a.status);
  const confirmed =
    pending.length > 0 &&
    pending.every((a) => a.link?.ready === true && a.link.state === "open");
  const pulls =
    !rest && pending.every((a) => a.link?.state === "open")
      ? pending.flatMap((a) => a.link?.url ?? [])
      : [];
  if (pending.length === actions.length) return { request, pulls, confirmed };
  const text = rest
    ? [...actions.map((a) => a.text), rest]
    : pending.map((a) => a.text);
  return { request: text.join(" "), pulls, confirmed };
}

function linkedPull(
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
  return found.length === 1 ? found[0] : undefined;
}

const below = (s: Session, topic: Topic) =>
  s.topics.filter((t) => t.parent === topic.id);

function branch(s: Session, topic: Topic, work: Work, depth: number): Branch[] {
  const said = s.history.filter((h) => h.topic === topic.id);
  const waits = waiting(s, topic, work)?.request;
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
