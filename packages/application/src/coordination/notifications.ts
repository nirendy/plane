import type { Action, Session, Signal } from "@plane/domain/session";
import type { ActivityReader } from "../ports";

export function ownership(s: Session, id: string) {
  const owners = s.control?.owners;
  let topic = s.topics.find((t) => t.id === id);
  while (topic) {
    const threads =
      owners && Object.hasOwn(owners, topic.id) ? owners[topic.id] : undefined;
    if (threads?.length) return { from: topic.id, threads };
    const parent = topic.parent;
    topic = s.topics.find((t) => t.id === parent);
  }
  return { from: null, threads: s.threadId ? [s.threadId] : [] };
}
export function recipient(s: Session, ids: string[], activity: ActivityReader) {
  const main = s.threadId!;
  const owners = new Set(ids.flatMap((id) => ownership(s, id).threads));
  const [id] = owners;
  if (owners.size !== 1 || id === main) return main;
  const child = activity([main])?.find((row) => row.id === id);
  return child?.parent === main && ["running", "idle"].includes(child.status)
    ? id
    : main;
}
export function savedChange(
  s: Session,
  action: Action,
  activity: ActivityReader,
  reversed?: Signal,
): Signal | undefined {
  if (!s.threadId || (s.control && s.control.mode !== "open")) return;
  let topic = "root";
  switch (action.type) {
    case "edit":
    case "route":
    case "answer":
    case "later":
    case "resume":
      topic = action.id;
      break;
    case "add":
      topic = s.focus;
      break;
    case "goal":
    case "coverage":
    case "agreeMeasures":
    case "reviseMeasures":
      break;
    case "undo":
      if (!reversed) return;
      topic = s.topics.some((t) => t.id === reversed.topic)
        ? reversed.topic
        : s.focus;
      break;
    default:
      return;
  }
  return {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    kind: "change",
    ...(action.type === "answer" ? { answerIndex: s.history.length - 1 } : {}),
    topic,
    status: "sending",
    recipient: recipient(s, [topic], activity),
    text: `${reversed ? `Undo ${reversed.id}` : action.type} · r${s.revision}`,
  };
}
