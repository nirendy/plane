import type {
  ActivityReader,
  TranscriptReader,
} from "@plane/application/ports";
import {
  type State,
  type Transcript,
  changeRequest,
  publishRequest,
} from "@plane/protocol";
import { readTurns } from "./adapters/t3/turns";
import { anchors } from "./adapters/t3/anchors";
import { focusHistory, sqliteSessions } from "./adapters/sqlite";
import { activity } from "./adapters/t3/activity";
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import {
  type ConversationPorts,
  Conflict,
  workspace,
} from "@plane/application/workspace";
import { t3Bridge } from "./adapters/t3/bridge";

export type Assets = (
  path: string,
) => Promise<{ body: Blob | string; type: string } | undefined>;
export type LocalOptions = {
  port: number;
  db: Database;
  bridge: ConversationPorts;
  readActivity: ActivityReader;
  assets?: Assets;
  transcript?: TranscriptReader;
  resolveAnchors?: typeof anchors;
};
export function serve({
  port,
  db,
  bridge,
  readActivity,
  assets,
  transcript,
  resolveAnchors = anchors,
}: LocalOptions) {
  const clients = new Set<ReadableStreamDefaultController<string>>();
  const repository = sqliteSessions(db);
  const app = workspace(
    repository,
    bridge,
    () => {
      for (const c of clients) c.enqueue("data: refresh\n\n");
    },
    readActivity,
    transcript,
  );
  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
  };
  const failure = (error: string, status = 400) =>
    Response.json({ error }, { status, headers });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    maxRequestBodySize: 65536,
    async fetch(req, srv) {
      const host = req.headers.get("host");
      if (
        (host !== `127.0.0.1:${srv.port}` &&
          host !== `localhost:${srv.port}`) ||
        (req.headers.has("origin") &&
          req.headers.get("origin") !== `http://${host}`)
      )
        return failure("Local access only.", 403);
      const path = new URL(req.url).pathname;
      if (
        req.method === "POST" &&
        (path === "/api/action" || path === "/api/publish")
      ) {
        if (
          req.headers.get("x-plane") !== "1" ||
          !req.headers.get("content-type")?.startsWith("application/json")
        )
          return failure("Invalid request.", 403);
        try {
          const result =
            path === "/api/publish"
              ? app.publish(publishRequest(await req.json()))
              : app.change(changeRequest(await req.json()));
          const compact = new URL(req.url).searchParams.get("compact") === "1";
          return Response.json(
            compact ? { ...result, history: result.history.slice(-3) } : result,
            { headers },
          );
        } catch (e) {
          return failure(
            e instanceof Error ? e.message : "Invalid action",
            e instanceof Conflict ? 409 : 400,
          );
        }
      }
      if (req.method !== "GET") return failure("Unsupported method.", 405);
      if (path === "/api/map") {
        const id = new URL(req.url).searchParams.get("thread");
        const session = app
          .state()
          .sessions.find((s) => id && s.threadId === id);
        return session
          ? Response.json(session, { headers })
          : failure("No linked map for this thread.", 404);
      }
      const params = new URL(req.url).searchParams;
      if (path === "/api/anchors") {
        const s = repository.latest(params.get("session") ?? "");
        if (!s?.threadId) return failure("Choose a linked map.", 404);
        try {
          const runs = resolveAnchors(s.threadId, focusHistory(db, s.id));
          return Response.json({ revision: s.revision, runs }, { headers });
        } catch {
          return failure("T3 context index unavailable.", 503);
        }
      }
      if (path === "/api/turns") {
        try {
          const page = app.turns(
            params.get("session") ?? "",
            params.get("before"),
          );
          return page
            ? Response.json(page satisfies Transcript, { headers })
            : failure("Choose a linked session.", 404);
        } catch {
          return failure("Thread history unavailable.", 503);
        }
      }
      if (path === "/api/context") {
        try {
          return Response.json(app.read(params), { headers });
        } catch (e) {
          return failure(e instanceof Error ? e.message : "Invalid request");
        }
      }
      if (path === "/api/state") {
        const state = app.state();
        if (params.get("compact") === "1")
          for (const s of state.sessions) {
            const events = repository
              .changes(s.id, Math.max(0, s.revision - 20))
              .reverse();
            Object.assign(s, {
              recentTopics: [
                ...new Set(
                  events.flatMap((event) => [
                    ...(event.topics ?? []),
                    event.topic,
                  ]),
                ),
              ].slice(0, 12),
            });
            s.history = s.history.slice(-3);
          }
        return Response.json({ ...state, activity: work } satisfies State, {
          headers,
        });
      }
      if (path === "/api/events") {
        srv.timeout(req, 0);
        let ref: ReadableStreamDefaultController<string>;
        return new Response(
          new ReadableStream<string>({
            start(c) {
              ref = c;
              clients.add(c);
              c.enqueue("data: refresh\n\n");
            },
            cancel() {
              clients.delete(ref);
            },
          }),
          { headers: { ...headers, "Content-Type": "text/event-stream" } },
        );
      }
      const asset = await assets?.(path);
      if (asset)
        return new Response(asset.body, {
          headers: { ...headers, "Content-Type": asset.type },
        });
      return failure("Not found", 404);
    },
  });
  let work: ReturnType<typeof activity> = null;
  function updateWork() {
    const next = readActivity(
      app.state().sessions.flatMap((s) => (s.threadId ? [s.threadId] : [])),
    );
    void app.advance(next);
    if (JSON.stringify(work) === JSON.stringify(next)) return;
    work = next;
    for (const c of clients) c.enqueue("data: refresh\n\n");
  }
  updateWork();
  const watch = setInterval(() => {
    if (
      clients.size ||
      app.state().sessions.some((s) => s.followUp?.status === "ready")
    )
      updateWork();
  }, 10000);
  void app.refresh();
  const timer = setInterval(() => {
    if (clients.size) void app.refresh();
  }, 90000);
  return {
    server,
    async close(this: void) {
      clearInterval(timer);
      clearInterval(watch);
      await server.stop(true);
      db.close();
    },
  };
}

export function start(assets: Assets) {
  process.umask(0o077);
  const dir = process.env.PLANE_HOME || `${homedir()}/.local/share/plane`;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { server } = serve({
    port: Number(process.env.PLANE_PORT || 47371),
    db: new Database(`${dir}/maps.sqlite`),
    bridge: t3Bridge(),
    readActivity: activity,
    transcript: readTurns,
    assets,
  });
  console.log(`Plane: ${server.url.href}`);
}
