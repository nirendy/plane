const result = await Bun.build({
  entrypoints: [import.meta.dir + "/../../src/web/app.js"],
  target: "browser",
  format: "iife",
});
if (!result.success) throw new AggregateError(result.logs);
export const browserCode = await result.outputs[0].text();
