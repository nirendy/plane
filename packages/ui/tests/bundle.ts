import { runInNewContext } from "node:vm";
const result = await Bun.build({
  entrypoints: [import.meta.dir + "/../src/browser/app.ts"],
  target: "browser",
  format: "iife",
});
if (!result.success) throw new AggregateError(result.logs);
const browserCode = await result.outputs[0].text();
export function launch(globals: Record<string, unknown>) {
  runInNewContext(browserCode, {
    setTimeout,
    clearTimeout,
    URLSearchParams,
    URL,
    Blob,
    TextEncoder,
    TextDecoder,
    structuredClone,
    console,
    ...globals,
  });
}
export const html = await Bun.file(
  `${import.meta.dir}/../../../apps/web/src/index.html`,
).text();
export const tick = (ms = 30) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
