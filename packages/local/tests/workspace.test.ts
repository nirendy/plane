import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { serve } from "../src/server";
import { t3Bridge } from "../src/adapters/t3/bridge";
test("Port forwarding returned 403 for localhost → accept the matching localhost port and origin", async () => {
  const { server, close } = serve({
    port: 0,
    db: new Database(":memory:"),
    bridge: t3Bridge(async () => []),
    readActivity: () => null,
  });
  try {
    const host = `localhost:${server.port}`;
    const response = await fetch(server.url + "api/state", {
      headers: { host, origin: `http://${host}` },
    });
    expect(response.status).toBe(200);
  } finally {
    await close();
  }
});
