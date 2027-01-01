import { localEnvironment, visibleTurns } from "./adapters/controlAccess";
import {
  feedback,
  pruneRatings,
  publishRatings,
  ratedThreads,
  type Feedback,
  type Rating,
} from "./adapters/feedback";
import { records, visible } from "./adapters/records";
import { secret } from "./adapters/sources";
import { ratingTargets } from "./adapters/t3/ratings";
import { eachOf } from "./work";

const rank = { low: 1, normal: 2, high: 3, critical: 4 };
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const fields = ["kind", "message", "vote", "importance", "comment", "previous"];
class RatingError extends Error {}

function parse(id: string, action: unknown) {
  if (
    !action ||
    typeof action !== "object" ||
    Array.isArray(action) ||
    Object.keys(action).some((key) => !fields.includes(key))
  )
    throw new RatingError("Invalid rating.");
  const { kind, message, vote, importance, comment, previous } =
    action as Record<string, unknown>;
  if (
    kind !== "rate" ||
    typeof id !== "string" ||
    !uuid.test(id) ||
    (message !== undefined &&
      (typeof message !== "string" || !/^[\w.:%-]{1,512}$/.test(message))) ||
    (previous !== undefined &&
      (typeof previous !== "string" || !uuid.test(previous))) ||
    (vote !== undefined && vote !== "like" && vote !== "dislike") ||
    (importance !== undefined &&
      (typeof importance !== "string" || !Object.hasOwn(rank, importance))) ||
    (comment !== undefined &&
      (typeof comment !== "string" ||
        !comment.trim() ||
        comment.length > 500 ||
        /[\p{Cc}\p{Zl}\p{Zp}]/u.test(comment) ||
        secret.test(comment)))
  )
    throw new RatingError("Invalid rating.");
  const rating: Rating = {
    id,
    message,
    vote,
    importance: importance as Rating["importance"],
    comment: comment?.trim(),
  };
  return { previous, rating, clear: !vote && !importance && !comment };
}

function allowed(
  thread: string,
  turns: string[],
  saved: Feedback[],
  message?: string,
) {
  const { hidden } = records();
  const messages = saved.flatMap((row) => row.message ?? []);
  if (message) messages.push(message);
  const targets = ratingTargets(thread, turns, messages);
  const permitted = (row: Feedback) => {
    const origin = targets.get(row.message);
    return (
      origin &&
      origin.turn === row.turn &&
      [row.model, row.agent, row.project, row.turn].every(
        (value) =>
          value == null || (typeof value === "string" && value.length <= 512),
      ) &&
      !secret.test(JSON.stringify(row)) &&
      visible(hidden, [thread, origin, row])
    );
  };
  return { target: targets.get(message), permitted };
}

export function rate(
  thread: string,
  id: string,
  action: unknown,
  turns: string[],
): void {
  try {
    const environment = localEnvironment();
    const { previous, rating, clear } = parse(id, action);
    if (
      typeof thread !== "string" ||
      !/^[a-z0-9][\w:.%-]*$/i.test(thread) ||
      encodeURIComponent(thread).length > 250
    )
      throw new RatingError("Conversation unavailable.");
    let shown: Feedback[] = [];
    feedback(environment, thread, (saved) => {
      const { target, permitted } = allowed(
        thread,
        turns,
        saved,
        rating.message,
      );
      const old = saved.find((row) => row.message === rating.message);
      if (!target) throw new RatingError("Rating unavailable.");
      const entry = { ...target, ...rating, at: new Date().toISOString() };
      if (!permitted(entry) || (old && !permitted(old)))
        throw new RatingError("Rating unavailable.");
      if (
        old?.id !== previous ||
        (clear && !old) ||
        saved.some((row) => row.id === id)
      )
        throw new RatingError("Rating changed. Refresh and try again.");
      const next = saved.filter((row) => row !== old);
      if (!clear) next.push(entry);
      if (next.length > 200)
        throw new RatingError("Too many ratings in this conversation.");
      shown = next.filter(permitted);
      return next;
    });
    publishRatings(thread, shown);
  } catch (error) {
    if (error instanceof RatingError) throw error;
    throw Error("Cannot save rating. Refresh before retrying.");
  }
}

async function current(environment: string, thread: string) {
  try {
    const turns = await visibleTurns(thread);
    if (localEnvironment() !== environment) return [];
    const saved = feedback(environment, thread);
    return saved.filter(allowed(thread, turns, saved).permitted);
  } catch {
    return [];
  }
}

let cursor = "";
export async function refreshRatings(): Promise<void> {
  try {
    const config = records();
    if (
      !config.controls ||
      !(process.env.PLANE_MAY_READ ?? config.mayRead).trim()
    )
      return pruneRatings([]);
    const environment = localEnvironment();
    const threads = ratedThreads(environment);
    pruneRatings(threads);
    const start = threads.findIndex((thread) => thread > cursor);
    const batch =
      start > 0 ? threads.slice(start, start + 8) : threads.slice(0, 8);
    cursor = batch.at(-1) ?? "";
    await eachOf(batch, async (thread) => {
      publishRatings(thread, await current(environment, thread));
    });
  } catch {
    try {
      pruneRatings([]);
    } catch {}
    throw Error("Cannot refresh ratings.");
  }
}

const priority = (row: Feedback) => rank[row.importance ?? "normal"];
export async function ratedAnswers(): Promise<unknown> {
  try {
    const environment = localEnvironment();
    const ratings: (Feedback & { thread: string })[] = [];
    await eachOf(ratedThreads(environment), async (thread) => {
      for (const entry of await current(environment, thread))
        ratings.push({ ...entry, thread });
      ratings.sort(
        (a, b) => priority(b) - priority(a) || b.at.localeCompare(a.at),
      );
      ratings.splice(100);
    });
    if (localEnvironment() !== environment) throw Error();
    return { environment, ratings };
  } catch {
    throw Error("Cannot read ratings.");
  }
}
