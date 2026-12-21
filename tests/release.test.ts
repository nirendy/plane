import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { serve } from "../src/server";
import { t3Bridge } from "../src/adapters/t3/bridge";

test("the browser can load the complete module graph but not private server files", async () => {
  const app = serve(
    0,
    new Database(":memory:"),
    t3Bridge(async () => []),
    () => null,
  );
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
        expect(entry.path.startsWith("./")).toBe(true);
        await load(entry.path);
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
    app.close();
  }
});

test("domain logic does not depend on infrastructure or the application layer", async () => {
  const dir = import.meta.dir + "/../src/domain";
  const compiler = new Bun.Transpiler({ loader: "ts" });
  for (const file of new Bun.Glob("*.ts").scanSync(dir)) {
    const code = await Bun.file(`${dir}/${file}`).text();
    for (const entry of compiler.scan(code).imports)
      expect(entry.path).toMatch(/^\.\/[a-z-]+$/);
  }
});
