import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { serve } from "../../src/server";
import { t3Bridge } from "../../src/adapters/t3/bridge";

for (const missing of [false, true])
  test(`isolated pause: ${missing ? "unknown activity" : "unfinished descendants"} survives checkpoint and resume — resuming requires an honest record of unfinished work`, async () => {
    const threadId = `fixture-${crypto.randomUUID()}`;
    const sent: string[] = [];
    const bridge = t3Bridge(async (args, input) => {
      if (args[0] === "list")
        return [{ threadId, title: "Test", status: "running" }];
      expect(args).toEqual(["send", threadId, "-"]);
      sent.push(input!);
      return { threadId, delivery: "queued" };
    });
    const rows = [
      { id: threadId, title: "Main", status: "running" },
      { id: "child", parent: threadId, title: "Review", status: "running" },
      { id: "nested", parent: "child", title: "Check", status: "queued" },
      {
        id: "finished",
        parent: threadId,
        title: "Completed",
        status: "completed",
      },
    ];
    const { server, close } = serve(0, new Database(":memory:"), bridge, () =>
      missing ? null : rows,
    );
    const post = async (body: unknown, path = "action", code = 200) => {
      const res = await fetch(new URL(`/api/${path}`, server.url), {
        method: "POST",
        headers: { "X-Plane": "1", "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(code);
      return res.json();
    };
    const read = async () => {
      const p = Bun.spawn(
        [
          process.execPath,
          `${import.meta.dir}/../../src/agent.ts`,
          "read",
          threadId,
        ],
        {
          env: { ...process.env, PLANE_PORT: String(server.port) },
          stdout: "pipe",
          stderr: "pipe",
          timeout: 3000,
        },
      );
      const out = await new Response(p.stdout).text();
      expect(await p.exited).toBe(0);
      return JSON.parse(out);
    };
    try {
      const s = await post({
        action: {
          type: "create",
          threadId,
          title: "Isolated check",
          group: "Test",
        },
      });
      const action = (revision: number, action: unknown, code = 200) =>
        post({ sessionId: s.id, revision, action }, "action", code);
      await action(s.revision, { type: "pause", id: "root" });
      const before = await read();
      expect(before.mode).toBe("pausing");
      expect(before.pendingChildren).toEqual(missing ? null : rows.slice(1, 3));
      expect(before.signals[0].status).toBe("queued");
      await action(before.revision, { type: "resumeSession" }, 400);
      await action(
        before.revision,
        { type: "ask", id: "root", text: "Do not send" },
        400,
      );
      const publish = {
        threadId,
        revision: before.revision,
        target: "root",
        ack: [before.signals[0].id],
        result: { answer: "Saved", topics: [] },
      };
      await post(publish, "publish", 400);
      const checkpoint = {
        done: "Saved",
        gaps: "Check outstanding work",
        next: "Read results",
      };
      await post(
        { ...publish, checkpoint: { ...checkpoint, gaps: "" } },
        "publish",
        400,
      );
      expect((await read()).signals).toHaveLength(1);
      rows.push({
        id: "new",
        parent: threadId,
        title: "Late child",
        status: "running",
      });
      const saved = await post(
        { ...publish, checkpoint: { ...checkpoint, children: [] } },
        "publish",
      );
      expect(saved.control.mode).toBe("paused");
      expect(saved.control.signals[0].status).toBe("acknowledged");
      const children = missing
        ? null
        : rows.slice(1).filter((r) => r.status !== "completed");
      expect(saved.control.checkpoint.children).toEqual(children);
      const paused = await read();
      expect(paused.checkpoint).toMatchObject(checkpoint);
      expect(paused.signals).toEqual([]);
      await action(
        paused.revision,
        { type: "steer", id: "root", text: "No" },
        400,
      );
      const reopened = await action(paused.revision, { type: "resumeSession" });
      expect(reopened.control.mode).toBe("open");
      expect(reopened.control.checkpoint).toEqual(saved.control.checkpoint);
      expect(reopened.followUp).toBeUndefined();
      expect(reopened.brief?.request).toBeUndefined();
      expect(reopened.decisionQueue ?? []).toEqual([]);
      expect(sent).toHaveLength(1);
    } finally {
      close();
    }
  });
