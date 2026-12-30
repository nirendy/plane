const result = await Bun.build({
  entrypoints: ["apps/cli/src/plane.ts"],
  target: "node",
  plugins: [
    {
      name: "node-sqlite",
      setup(build) {
        build.onResolve({ filter: /^bun:sqlite$/ }, () => ({
          path: require.resolve("./adapters/node-sqlite"),
        }));
      },
    },
  ],
});

const bundle = await result.outputs[0].text();
await Bun.write(
  "dist/plane.mjs",
  bundle.replace(/^#!.*\n/, "#!/usr/bin/env node\n"),
);
