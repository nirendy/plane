export function browserAssets(html: Blob) {
  const browser = new Bun.Transpiler({ loader: "ts", target: "browser" });
  const root = `${import.meta.dir}/browser`;
  return async (path: string) => {
    if (path === "/" || path === "/index.html")
      return { body: html, type: "text/html; charset=utf-8" };
    if (path === "/app.css")
      return {
        body: Bun.file(`${root}/app.css`),
        type: "text/css; charset=utf-8",
      };
    if (!/^\/(?:[\w-]+\/)*[\w-]+\.js$/.test(path)) return;
    const file = Bun.file(`${root}${path.slice(0, -3)}.ts`);
    if (await file.exists())
      return {
        body: browser.transformSync(await file.text()),
        type: "text/javascript; charset=utf-8",
      };
    return undefined;
  };
}
