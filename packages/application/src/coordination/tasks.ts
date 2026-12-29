import type { Session } from "@plane/domain/session";
import { waitingView } from "./view";
import { activeStep, projectOf, stepsView, type Link, type Work } from "./work";

type Task = {
  kind: "pr" | "issue" | "question" | "step";
  title: string;
  label: string;
  url: string | null;
  needsYou: boolean;
  since: string;
  threads: { id: string; title: string }[];
  step: string | null;
};
type Owned = { key: string; project: string; task: Task };

const nowhere = "No project";

export function projectsView(chats: { session: Session; work: Work }[]) {
  const tasks = new Map<string, Owned>();
  for (const { key, project, task } of chats.flatMap(openTasks)) {
    const same = tasks.get(key);
    if (same) same.task.threads.push(...task.threads);
    else tasks.set(key, { key, project, task });
  }
  return [...Map.groupBy(tasks.values(), (t) => t.project)]
    .map(([project, owned]) => ({ project, tasks: owned.map((o) => o.task) }))
    .sort(
      (a, b) => Number(a.project === nowhere) - Number(b.project === nowhere),
    );
}

function openTasks({ session: s, work }: { session: Session; work: Work }) {
  const threads = [{ id: s.threadId ?? "", title: work.title }];
  const active = activeStep(s);
  const projectAt = (step: string | null) =>
    mostly(work.links.filter((l) => active(l.at) === step)) ??
    (projectOf(s) || (mostly(work.links) ?? nowhere));
  const links = work.links
    .filter((l) => l.state === "open" || l.state === "unknown")
    .map(
      ({ at: since, project, kind, title, label, url }): Owned => ({
        key: url ?? `${project}: ${title}`,
        project,
        task: {
          kind,
          title,
          label,
          url,
          needsYou: kind === "pr",
          since,
          threads: [...threads],
          step: active(since),
        },
      }),
    );
  const own = (
    key: string,
    task: Pick<Task, "kind" | "title" | "label" | "since" | "step">,
  ): Owned => ({
    key: `${s.id} ${key}`,
    project: projectAt(task.step),
    task: { ...task, url: null, needsYou: task.kind === "question", threads },
  });
  return [
    ...links,
    ...waitingView([s])
      .filter((q) => !onlyMerges(q.request))
      .map((q) =>
        own(q.topic, {
          kind: "question",
          title: q.question,
          label: "",
          since: q.asked,
          step:
            s.steps?.find((x) => x.topics.includes(q.topic))?.id ??
            active(q.asked),
        }),
      ),
    ...stepsView(s, work)
      .filter((step) => step.state === "open")
      .map(({ id, note, label, since }) =>
        own(`step ${id}`, {
          kind: "step",
          title: note,
          label,
          since,
          step: id,
        }),
      ),
  ];
}

const mostly = (links: Link[]) =>
  [...Map.groupBy(links, (l) => l.project).values()].toSorted(
    (a, b) => b.length - a.length,
  )[0]?.[0].project;

const onlyMerges = (request: string) =>
  /^(?:Merge [^.#]+#\d+\.\s*)+$/.test(request);
