import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { serve } from "@plane/local";
import { browserAssets } from "@plane/ui/assets";

test("the browser can load the complete module graph but not private server files — the browser needs its assets but not private data", async () => {
  const app = serve({
    port: 0,
    db: new Database(":memory:"),
    bridge: {
      threads: async () => [],
      ask: async () => {
        throw Error("Unexpected reply");
      },
      signal: async () => {
        throw Error("Unexpected signal");
      },
    },
    readActivity: () => null,
    assets: browserAssets(
      Bun.file(`${import.meta.dir}/../../apps/web/src/index.html`),
    ),
  });
  try {
    const get = (file: string) => fetch(new URL(file, app.server.url));
    const html = await (await get("/")).text();
    expect(html).toContain('<script type="module" src="app.js">');
    const visited = new Set<string>();
    async function load(file: string) {
      if (visited.has(file)) return;
      visited.add(file);
      const response = await get(file);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("javascript");
      const code = await response.text();
      const imports = new Bun.Transpiler({ loader: "js" }).scanImports(code);
      for (const entry of imports) {
        expect(entry.path).toMatch(/^\.{1,2}\//);
        const relative = new URL(entry.path, new URL(file, app.server.url));
        await load("." + relative.pathname);
      }
    }
    await load("./app.js");
    expect(visited.has("./context-draft.js")).toBe(true);
    for (const name of [
      "server.ts",
      "agent.ts",
      "maps.sqlite",
      ".env",
      "adapters/t3/output.json",
    ])
      expect((await get(name)).status).toBe(404);
  } finally {
    await app.close();
  }
});
