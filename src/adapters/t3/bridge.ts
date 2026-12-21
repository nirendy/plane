import { prompt } from "../../application/prompt";
import type { Session, MapResult } from "../../domain/session";

type Thread = {
  threadId: string;
  title: string;
  status: string;
  archived?: boolean;
  settled?: boolean;
  pendingRequestCount?: number;
  waitingForInput?: boolean;
  parentThreadId?: string | null;
};
export type Result = MapResult;
export type Run = (args: string[], input?: string) => Promise<any>;

const run: Run = async (args, input) => {
  const proc = Bun.spawn(["t3", "thread", ...args, "--json"], {
    cwd: process.env.PLANE_PROJECT || process.cwd(),
    stdin: input === undefined ? "ignore" : new Blob([input]),
    stdout: "pipe",
    stderr: "pipe",
    timeout: input ? 600000 : 20000,
  });
  const [text, code, diagnostic] = await Promise.all([
    new Response(proc.stdout).text(),
    proc.exited,
    new Response(proc.stderr).text(),
  ]);
  if (
    code &&
    input &&
    /output schema is not a usable JSON Schema/i.test(diagnostic)
  )
    throw Error(
      "T3 rejected the response schema before delivery. Nothing sent.",
    );
  if (code === 2 && input)
    throw Error(
      "T3 needs your input. Open the thread in T3 before asking again.",
    );
  if (code !== 0)
    throw Error(
      input
        ? "No completed turn received. Check T3 before retrying; work may still be running."
        : "Cannot list project threads. Check that T3 is running.",
    );
  return JSON.parse(text);
};

export function t3Bridge(exec: Run = run) {
  async function list() {
    const threads: Thread[] = await exec(["list"]);
    return threads.filter(
      (t) =>
        !t.parentThreadId && /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(t.threadId),
    );
  }
  async function destination(id: string, main: string) {
    if (id === main) return (await list()).find((t) => t.threadId === id);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_:%.-]*$/.test(id)) return;
    const { thread } = (await exec(["show", id, "--messages", "0"])) as {
      thread: Thread;
    };
    if (
      thread?.threadId === id &&
      thread.parentThreadId === main &&
      !thread.archived &&
      !thread.settled &&
      ["running", "idle"].includes(thread.status)
    )
      return thread;
  }
  return {
    async threads() {
      return (await list()).map((t) => ({ id: t.threadId, title: t.title }));
    },
    async signal(
      id: string,
      message: string,
      claim?: () => boolean,
      main = id,
    ) {
      const t = await destination(id, main);
      if (
        !t ||
        t.waitingForInput ||
        t.pendingRequestCount ||
        !["completed", "running", "idle", "interrupted"].includes(t.status)
      )
        throw Error(
          "Not sent: check pending requests in T3. The signal remains in Plane.",
        );

      if (claim && (!["completed", "idle"].includes(t.status) || !claim()))
        throw Error("Not sent: thread or map changed.");
      const r = await exec(["send", id, "-"], message);
      if (
        r.threadId !== id ||
        !["queued", "started", "steered", "restarted"].includes(r.delivery)
      )
        throw Error("Delivery unconfirmed. Check T3 before retrying.");
      return r.delivery as string;
    },
    async ask(
      session: Session,
      target: string,
      text: string,
      reply = false,
    ): Promise<Result> {
      const id = reply
        ? (session.delivery?.recipient ?? session.threadId)
        : session.threadId;
      if (!id || !session.threadId)
        throw Error("Choose a linked T3 conversation to ask a question.");
      const thread = await destination(id, session.threadId);
      if (
        !thread ||
        thread.waitingForInput ||
        (thread.pendingRequestCount ?? 0) > 0 ||
        (!(reply && thread.status === "running") &&
          !["completed", "idle", "interrupted"].includes(thread.status))
      )
        throw Error(
          "Thread unavailable, busy or awaiting input. Check T3 first. Nothing sent.",
        );
      const result = await exec(
        [
          "send",
          id,
          "-",
          "--wait",
          "--output-schema",
          `${import.meta.dir}/${reply ? "reply" : "output"}.json`,
        ],
        prompt(session, target, text, reply),
      );
      if (
        result.threadId !== id ||
        result.status !== "completed" ||
        !result.output
      )
        throw Error("No matching map update returned. Check the thread in T3.");
      if (reply) {
        const { answer, status, next, request, nextTicket } = result.output;
        return {
          answer,
          topics: [],
          ...(status
            ? {
                brief: {
                  phase: session.brief?.phase ?? "",
                  status,
                  next: next ?? "",
                  nextTicket,
                  request,
                },
              }
            : {}),
        };
      }
      return result.output;
    },
  };
}
