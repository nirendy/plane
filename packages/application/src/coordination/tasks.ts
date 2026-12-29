import type { Session } from "@plane/domain/session";
import { requests } from "./view";
import {
  activeStep,
  projectOf,
  projectsOf,
  stepsView,
  type Link,
  type Work,
} from "./work";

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

export type Project = {
  name: string;
  goal: string;
  parts: { name: string; about: string }[];
};
type Chat = {
  id: string;
  title: string;
  goal: string;
  at: string;
  part: string | null;
  steps: Pick<
    ReturnType<typeof stepsView>[number],
    "id" | "label" | "role" | "state" | "now" | "since"
  >[];
};
type Known = { session: Session; work: Work };

const nowhere = "No project";

export function projectsView(chats: Known[], described: Project[] = []) {
  const tasks = new Map<string, Owned>();
  const merges = new Set<string>();
  for (const { key, project, task } of chats.flatMap((chat) =>
    openTasks(chat, merges),
  )) {
    const same = tasks.get(key);
    if (same) same.task.threads.push(...task.threads);
    else tasks.set(key, { key, project, task });
  }
  for (const { key, task } of tasks.values())
    if (task.kind === "pr") task.needsYou &&= merges.has(key);
  const owned = Map.groupBy(tasks.values(), (t) => t.project);
  const members = Map.groupBy(
    chats.flatMap((chat) => memberships(chat, owned)),
    (m) => m.project,
  );
  const ready = new Map<string, boolean>();
  for (const { work } of chats)
    for (const link of work.links)
      if (link.kind === "pr" && link.url && link.ready !== undefined)
        ready.set(
          link.url,
          ready.get(link.url) !== false && link.state === "open" && link.ready,
        );
  for (const { task } of tasks.values())
    if (task.kind === "pr")
      task.needsYou &&= !!task.url && ready.get(task.url) === true;
  const about = new Map(described.map((project) => [project.name, project]));
  return [...new Set([...owned.keys(), ...members.keys(), ...about.keys()])]
    .map((project) => ({
      project,
      goal: about.get(project)?.goal ?? "",
      parts: about.get(project)?.parts ?? [],
      tasks: (owned.get(project) ?? []).map((o) => o.task),
      chats: (members.get(project) ?? [])
        .map((m) => m.chat)
        .sort((a, b) => b.at.localeCompare(a.at)),
    }))
    .sort(
      (a, b) => Number(a.project === nowhere) - Number(b.project === nowhere),
    );
}

function memberships({ session: s, work }: Known, busy: Map<string, unknown>) {
  const chat = {
    id: s.threadId ?? "",
    title: work.title,
    goal: s.topics[0].question,
    at: s.history.at(-1)?.at ?? "",
  };
  const steps = stepsView(s, work).map(
    ({ id, label, role, state, now, since }) => ({
      id,
      label,
      role,
      state,
      now,
      since,
    }),
  );
  const own = projectOf(s);
  const projects = projectsOf(s, work);
  const shown = projects.filter((name) => name === own || busy.has(name));
  return (shown.length ? shown : [projects[0] ?? nowhere]).map((project) => {
    const isOwn = project === own;
    const place: Chat = {
      ...chat,
      part: isOwn ? partOf(s) : null,
      steps: isOwn ? steps : [],
    };
    return { project, chat: place };
  });
}

const partOf = (s: Session) => s.group.split(" / ")[1] ?? null;

function openTasks({ session: s, work }: Known, merges: Set<string>) {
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
    ...requests(s, work).flatMap(({ ticket: q, pulls }) => {
      if (pulls.length) {
        for (const url of pulls) merges.add(url);
        return [];
      }
      return own(q.topic, {
        kind: "question",
        title: q.question,
        label: "",
        since: q.asked,
        step:
          s.steps?.find((x) => x.topics.includes(q.topic))?.id ??
          active(q.asked),
      });
    }),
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
