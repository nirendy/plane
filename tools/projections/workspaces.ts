import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { analyze } from "../analysis/source.ts";
import { Graph } from "./graph.ts";
const { repository: r } = JSON.parse(readFileSync(0, "utf8"));
const files: string[] = JSON.parse(readFileSync(r.files.file, "utf8")).sort();
const { workspaces, entries, sources, imports, content } = analyze(
  join(r.root, r.project),
  r.checkout,
  files,
);
const graph = new Graph();
for (const [dir, { name, dependencies }] of workspaces) {
  const app = dir.startsWith("apps/");
  const paths = files.filter((path) => path.startsWith(`${dir}/src/`));
  const tests = files.filter(
    (path) => path.startsWith(`${dir}/tests/`) && path.endsWith(".test.ts"),
  );
  const manifest = `${dir}/package.json`;
  const surface = Object.fromEntries(
    [...entries].filter(([, path]) => path.startsWith(dir + "/")),
  );
  const adapters = paths.filter((p) => p.includes("/adapters/"));
  graph.add(name, app ? "application" : "package", name, manifest, {
    directory: dir,
    entrypoints: app
      ? Object.fromEntries(
          paths.map((p) => [p, content(p).trimEnd().split("\n").length]),
        )
      : undefined,
    exports: surface,
    adapters,
    tests,
    modules: paths.length,
  });
  for (const dep of [...dependencies].sort())
    if (dep.startsWith("@plane/")) {
      const uses = new Set<string>();
      for (const path of paths) {
        const file = sources.get(path);
        if (!file) continue;
        for (const { specifier } of imports(file))
          if (specifier === dep || specifier.startsWith(dep + "/"))
            uses.add(specifier);
      }
      graph.link(name, dep, "depends-on", manifest, {
        imports: [...uses].sort(),
      });
    }
  for (const path of paths.filter((p) => p.endsWith(".html"))) {
    for (const [, asset] of content(path).matchAll(
      /<script\b[^>]*\bsrc=["']([^"']+)["']/gi,
    )) {
      for (const [entry, target] of entries)
        if (posix.basename(target).replace(/\.ts$/, ".js") === asset) {
          const owner = entry.split("/").slice(0, 2).join("/");
          graph.link(name, owner, "loads", path, { asset, entry });
        }
    }
  }
}
graph.emit();
