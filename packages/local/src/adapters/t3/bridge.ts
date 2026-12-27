import type {
  ReplyRequest,
  NotificationDelivery,
} from "@plane/application/ports";
import type { MapResult } from "@plane/domain/session";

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

type Run = (args: string[], input?: string) => Promise<unknown>;
function response(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid provider response.");
  return value as Record<string, unknown>;
}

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

export async function remind(id: string, message: string, exec: Run = run) {
  const { thread } = (await exec(["show", id, "--messages", "0"])) as {
    thread: Thread;
  };
  if (
    thread?.threadId !== id ||
    thread.archived ||
    thread.settled ||
    thread.waitingForInput ||
    thread.pendingRequestCount ||
    !["completed", "idle"].includes(thread.status)
  )
    return false;
  await exec(["send", id, "-"], message);
  return true;
}

export function t3Bridge(exec: Run = run) {
  async function list() {
    const threads = (await exec(["list"])) as Thread[];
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
    return undefined;
  }
  return {
    async threads() {
      return (await list()).map((t) => ({ id: t.threadId, title: t.title }));
    },
    async signal({
      recipient: id,
      message,
      claim,
      main,
    }: Parameters<NotificationDelivery>[0]) {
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
      const r = response(await exec(["send", id, "-"], message));
      if (
        r.threadId !== id ||
        typeof r.delivery !== "string" ||
        !["queued", "started", "steered", "restarted"].includes(r.delivery)
      )
        throw Error("Delivery unconfirmed. Check T3 before retrying.");
      return r.delivery;
    },
    async ask(
      this: void,
      { recipient: id, main, reply, message, phase }: ReplyRequest,
    ): Promise<MapResult> {
      const thread = await destination(id, main);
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
      const result = response(
        await exec(
          [
            "send",
            id,
            "-",
            "--wait",
            "--output-schema",
            `${import.meta.dir}/${reply ? "reply" : "output"}.json`,
          ],
          message,
        ),
      );
      if (
        result.threadId !== id ||
        result.status !== "completed" ||
        !result.output
      )
        throw Error("No matching map update returned. Check the thread in T3.");
      if (reply) {
        const { answer, status, next, request, nextTicket } =
          result.output as Pick<MapResult, "answer"> &
            NonNullable<MapResult["brief"]>;
        return {
          answer,
          topics: [],
          ...(status
            ? {
                brief: {
                  phase,
                  status,
                  next: next ?? "",
                  nextTicket,
                  request,
                },
              }
            : {}),
        };
      }
      return result.output as MapResult;
    },
  };
}
