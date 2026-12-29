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
      branch(s, t, s.routes?.[t.id]?.scope === "outside" ? 1 : 0),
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

export const waitingView = (sessions: Session[]) =>
  sessions.flatMap((s) =>
    s.topics
      .filter((t) => s.threadId && waitsForUser(s, t))
      .map((t) => ({
        thread: s.threadId,
        project: s.group,
        goal: s.topics[0].question,
        topic: t.id,
        question: t.question,
        request: t.next,
        answers: quickAnswers(t.next),
        asked:
          s.routes?.[t.id]?.asked ??
          s.history.findLast((h) => h.topic === t.id)?.at ??
          "",
      })),
  );

const waitsForUser = (s: Session, t: Topic) =>
  t.state === "open" && s.routes?.[t.id]?.owner === "user";

const below = (s: Session, topic: Topic) =>
  s.topics.filter((t) => t.parent === topic.id);

function branch(s: Session, topic: Topic, depth: number): Branch[] {
  const said = s.history.filter((h) => h.topic === topic.id);
  const waits = waitsForUser(s, topic);
  return [
    {
      id: topic.id,
      question: topic.question,
      depth,
      state: waits ? "waits" : topic.state,
      now: topic.state === "open" && topic.id === s.focus,
      note: waits
        ? topic.next
        : (said
            .findLast((h) => settled.test(h.text))
            ?.text.replace(settled, "") ?? ""),
      since: said[0]?.at ?? "",
    },
    ...below(s, topic).flatMap((t) => branch(s, t, depth + 1)),
  ];
}
