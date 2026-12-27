import { continuation } from "@plane/domain/continuation";
import { context } from "./checkpoints";
import type { ActivityReader, SessionStore, TranscriptReader } from "../ports";
export function sessionQueries(
  storePort: Pick<SessionStore, "sessions" | "latest" | "changes">,
  readActivity: ActivityReader,
  transcript?: TranscriptReader,
) {
  const { sessions } = storePort;
  function childSnapshot(id: string) {
    const family = readActivity([id]);
    if (!family?.some((row) => row.id === id)) return null;
    return family
      .filter((row) => row.id !== id && row.status !== "completed")
      .map((row) => ({
        id: row.id,
        parent: row.parent ?? null,
        title: row.title || row.id,
        status: row.status || "unknown",
      }));
  }
  return {
    childSnapshot,
    turns(this: void, session: string, before: string | null) {
      const id = storePort.latest(session)?.threadId;
      if (!id) return null;
      if (!transcript) throw Error("Transcript unavailable.");
      return transcript(id, before);
    },
    read(this: void, params: URLSearchParams): Record<string, unknown> {
      if (params.has("continuation")) {
        const token = params.get("continuation");
        return continuation(
          sessions().find((row) => row.followUp?.token === token),
        );
      }
      const s = sessions().find(
        (s) =>
          s.id === params.get("session") ||
          (s.threadId && s.threadId === params.get("thread")),
      );
      if (!s) throw Error("Unknown session.");
      const out = context(s, params);
      if (s.control?.mode === "pausing" && s.threadId)
        out.pendingChildren = childSnapshot(s.threadId);
      if (params.has("since")) {
        const since = Number(params.get("since"));
        if (!Number.isSafeInteger(since) || since < 0 || since > s.revision)
          throw Error("Invalid revision");
        const changes = storePort.changes(s.id, since);
        const topic = params.get("topic");
        const page = changes.slice(0, 20);
        out.changes = topic
          ? page
              .filter((row) => row.topic === topic)
              .map((row) => ({
                ...row,
                topics: row.topics.filter((id) => id === topic),
              }))
          : page;
        out.through = page.at(-1)?.revision ?? since;
        out.more = changes.length > 20;
        out.reset = since < s.revision && changes[0]?.revision !== since + 1;
      }
      return out;
    },
  };
}
