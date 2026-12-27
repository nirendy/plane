#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { trail, type Mark } from "@plane/domain/marks";
import type { Session, Topic } from "@plane/domain/session";
import { localMarks, usage } from "@plane/local/marks";
import { exchange } from "./agent";

const { values, positionals } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  strict: false,
  options: {
    thread: { type: "string" },
    under: { type: "string" },
    detour: { type: "boolean" },
    all: { type: "boolean" },
    parked: { type: "boolean" },
    project: { type: "string" },
  },
});
const [verb, ...words] = positionals;
const all = values.all === true;
function target(needed: number) {
  if (words.length < needed || words.length > needed + 1)
    throw Error(`Put the text in quotes.\n${usage}`);
  return words.length > needed ? { id: words[0] } : {};
}

function parse(): Mark | undefined {
  switch (verb) {
    case "open":
      return {
        type: "open",
        question: words.join(" "),
        detour: values.detour === true,
        ...(typeof values.under === "string" ? { under: values.under } : {}),
        ...(typeof values.project === "string"
          ? { project: values.project }
          : {}),
      };
    case "project":
      return { type: "project", name: words.join(" ") };
    case "close":
      return { type: "close", ...target(1), outcome: words.at(-1) ?? "", all };
    case "park":
      return { type: "park", ...target(1), until: words.at(-1) ?? "", all };
    case "return":
      return { type: "return", ...(words.length ? { id: words[0] } : {}) };
    case "handoff":
      return {
        type: "handoff",
        ...target(2),
        to: words.at(-2) ?? "",
        bring: words.at(-1) ?? "",
      };
    case "stay":
      return { type: "stay" };
    default:
      return undefined;
  }
}

function where(s: Session) {
  const names = trail(s, s.focus)
    .map((t) => t.question)
    .reverse();
  return `Now: ${names.join(" › ")} (${s.focus})`;
}

function show(thread: string) {
  const path = localMarks().look(thread);
  if (!path) return `No path yet. Start one: plane open "the main question"`;
  const { session: s, work } = path;
  const back = new Map(path.returned.map((w) => [w.topic, w.title]));
  const adrift = new Set(path.unowned.map((t) => t.id));
  const open = s.topics.slice(1).filter((t) => t.state === "open");
  const lines = (title: string, topics: Topic[], note: (t: Topic) => string) =>
    topics.length
      ? [`${title}:`, ...topics.map((t) => `  ${t.id} · ${note(t)}`)]
      : [];
  const user = open.filter((t) => s.routes?.[t.id]?.owner === "user");
  const away = open.filter(
    (t) => !user.includes(t) && s.control?.owners[t.id]?.length,
  );
  const mine = open.filter((t) => !user.includes(t) && !away.includes(t));
  const parked = s.topics.filter((t) => t.state === "parked");
  return [
    ...(s.group ? [`Project: ${s.group}`] : []),
    where(s),
    ...lines(
      "Waits for the user",
      user,
      (t) => `${t.question}${t.next ? ` · ${t.next}` : ""}`,
    ),
    ...lines("Handed off", away, (t) => {
      const titles = (s.control?.owners[t.id] ?? []).flatMap(
        (id) => work.find((w) => w.id === id)?.title ?? [],
      );
      return `${t.question}${back.has(t.id) ? ` · came back from "${back.get(t.id)}", not used yet` : titles.length ? ` · with "${titles.join('", "')}"` : ""}`;
    }),
    ...lines(
      "Open",
      mine,
      (t) => `${t.question}${adrift.has(t.id) ? " · no owner" : ""}`,
    ),
    ...(values.parked
      ? lines(
          "Parked",
          parked,
          (t) => `${t.question} · ${s.routes?.[t.id]?.revisit || "no reason"}`,
        )
      : [`Parked: ${parked.length} (plane --parked)`]),
  ].join("\n");
}

function waiting() {
  const found = localMarks().waiting();
  return (
    found
      .map((w) =>
        [
          `${w.title} (${w.thread})`,
          ...w.topics.map((t) => `  ${t.next || t.question}`),
        ].join("\n"),
      )
      .join("\n") || "Nothing waits for the user."
  );
}

const thread =
  typeof values.thread === "string"
    ? values.thread
    : process.env.T3CODE_THREAD_ID;
try {
  if (["read", "publish", "resume", "finish"].includes(verb))
    await exchange(process.argv.slice(2));
  else if (verb === "watch") {
    await localMarks().watch(words);
  } else if (verb === "waiting") console.log(waiting());
  else if (!thread) throw Error("Run inside T3, or add --thread ID.");
  else if (!verb) console.log(show(thread));
  else {
    const mark = parse();
    if (!mark) throw Error(usage);
    console.log(where(localMarks().save(thread, mark)));
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
