import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { serve } from "../../src/server";
import { t3Bridge } from "../../src/adapters/t3/bridge";

for (const late of [false, true]) {
  test(`steering via HTTP and CLI is acknowledged once (${late ? "late" : "early"} delivery report) — out-of-order receipts must not duplicate the correction`, async () => {
    const threadId = `disposable-${crypto.randomUUID()}`;
    const sent: string[] = [];
    const transport = Promise.withResolvers<void>();
    const bridge = t3Bridge(async (args, input) => {
      if (args[0] === "list")
        return [{ threadId, title: "Fixture", status: "running" }];
      expect(args).toEqual(["send", threadId, "-"]);
      sent.push(input!);
      if (late) await transport.promise;
      return { threadId, delivery: "queued" };
    });
    const { server, close } = serve(0, new Database(":memory:"), bridge);
    const post = (body: unknown) =>
      fetch(new URL("/api/action", server.url), {
        method: "POST",
        headers: { "content-type": "application/json", "x-plane": "1" },
        body: JSON.stringify(body),
      });
    async function cli(payload?: unknown, expected = 0) {
      const child = Bun.spawn(
        [
          process.execPath,
          `${import.meta.dir}/../../src/agent.ts`,
          payload ? "publish" : "read",
          threadId,
        ],
        {
          env: { ...process.env, PLANE_PORT: String(server.port) },
          stdin: payload ? new Blob([JSON.stringify(payload)]) : "ignore",
          stdout: "pipe",
          stderr: "pipe",
          timeout: 3000,
        },
      );
      const [code, out, err] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      expect(code).toBe(expected);
      return code ? err : JSON.parse(out);
    }
    try {
      const s = await (
        await post({
          action: {
            type: "create",
            threadId,
            title: "Fixture",
            group: "Tests",
          },
        })
      ).json();
      const correction = {
        sessionId: s.id,
        revision: s.revision,
        action: { type: "steer", id: "root", text: "Keep the source labels." },
      };
      const response = await post(correction);
      expect(response.status).toBe(200);
      const signal = (await response.json()).control.signals[0];
      expect((await post(correction)).status).toBe(409);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain(signal.id);
      const before = await cli();
      expect(before.signals).toHaveLength(1);
      expect(before.signals[0]).toMatchObject({
        id: signal.id,
        text: correction.action.text,
        status: late ? "sending" : "queued",
      });
      const receipt = {
        target: "root",
        revision: before.revision,
        ack: [signal.id],
        result: { answer: "Source labels retained.", topics: [] },
      };
      expect(
        await cli({ ...receipt, ack: [signal.id, signal.id] }, 1),
      ).toContain("outstanding");
      const saved = await cli(receipt);
      transport.resolve();
      expect(await cli(receipt, 1)).toContain("revision");
      expect(await cli({ ...receipt, revision: saved.revision }, 1)).toContain(
        "outstanding",
      );
      const after = await cli();
      expect(after.signals).toEqual([]);
      expect(after.revision).toBe(saved.revision);
      const map = await (
        await fetch(new URL(`/api/map?thread=${threadId}`, server.url))
      ).json();
      expect(
        map.history.filter((h: any) => h.text === receipt.result.answer),
      ).toHaveLength(1);
      expect(map.control.signals[0].status).toBe("acknowledged");
      expect(map.brief?.request).toBeUndefined();
      expect(sent).toHaveLength(1);
    } finally {
      transport.resolve();
      close();
    }
  });
}
