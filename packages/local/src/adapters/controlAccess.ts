import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { records, visible } from "./records";
import { savedSession } from "./sqlite";
import { permittedTurns } from "./permit";
import { statePath } from "./t3/activity";
import { endedSince } from "./t3/runs";

export function localEnvironment() {
  const inbox = records().controls?.inbox;
  if (!inbox || realpathSync(inbox) !== inbox)
    throw Error("Review controls are not configured.");
  const stat = lstatSync(inbox);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid?.() ||
    stat.mode & 0o077
  )
    throw Error("Use a private inbox.");
  const id = readFileSync(
    join(dirname(statePath()), "environment-id"),
    "utf8",
  ).trim();
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw Error("Unavailable environment.");
  return id;
}

export const validThread = (thread: string) =>
  typeof thread === "string" &&
  /^[a-z0-9][\w:.%-]{0,249}$/i.test(thread) &&
  encodeURIComponent(thread).length <= 250;
export async function visibleTurns(thread: string) {
  const config = records();
  const check = process.env.PLANE_MAY_READ ?? config.mayRead;
  if (
    !config.controls ||
    !check.trim() ||
    !validThread(thread) ||
    !visible(config.hidden, thread) ||
    (savedSession(thread, false)?.control?.mode ?? "open") !== "open" ||
    !endedSince("", undefined, true, thread).length
  )
    throw Error("Conversation unavailable.");
  const turns = await permittedTurns(thread, check);
  if (!turns.length) throw Error("Conversation unavailable.");
  return turns.map((t) => t.id);
}
