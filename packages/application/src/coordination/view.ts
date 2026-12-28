import type { Session, Topic } from "@plane/domain/session";

type Branch = Pick<Topic, "id" | "question"> & {
  depth: number;
  state: Topic["state"] | "waits";
  now: boolean;
  note: string;
  since: string;
};

const settled = /^\[(?:close|park)\] /;

export function pathView(s: Session) {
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
  };
}

const below = (s: Session, topic: Topic) =>
  s.topics.filter((t) => t.parent === topic.id);

function branch(s: Session, topic: Topic, depth: number): Branch[] {
  const said = s.history.filter((h) => h.topic === topic.id);
  const waits =
    topic.state === "open" && s.routes?.[topic.id]?.owner === "user";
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
