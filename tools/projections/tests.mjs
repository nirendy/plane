import { readFileSync } from "node:fs";
import { join } from "node:path";
import { analyze } from "../analysis/source.mjs";
import { testCases } from "../analysis/test-cases.mjs";
import { Graph } from "./graph.mjs";
const { repository } = JSON.parse(readFileSync(0, "utf8"));
const paths = JSON.parse(readFileSync(repository.files.file, "utf8")).sort();
const { ts, content } = analyze(
  join(repository.root, repository.project),
  repository.checkout,
  [],
);
const graph = new Graph("database/v0");
for (const path of paths.filter((path) => /^tests\/.*\.test\.ts$/.test(path))) {
  const file = ts.createSourceFile(
    path,
    content(path),
    ts.ScriptTarget.Latest,
    true,
  );
  if (file.parseDiagnostics.length) throw Error(`${path}: cannot parse tests`);
  const suite = path.slice(6, -8);
  graph.add(suite, "table", suite, path);
  for (const { what, why, node } of testCases(ts, file)) {
    const key = `${suite}::${what}`;
    if (graph.entities.has(key)) throw Error(`${path}: duplicate test ${what}`);
    graph.add(key, "column", what, node, {
      type: why || "Reason not recorded in this revision",
      why,
      scope: suite.split("/")[0],
    });
    graph.link(suite, key, "contains", node);
  }
}
graph.emit();
