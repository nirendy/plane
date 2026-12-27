import { readFileSync } from "node:fs";
import { join } from "node:path";
import { analyze, parseError } from "../analysis/source.ts";
import { testCases } from "../analysis/test-cases.ts";
import { Graph } from "./graph.ts";
const { repository } = JSON.parse(readFileSync(0, "utf8"));
const paths: string[] = JSON.parse(
  readFileSync(repository.files.file, "utf8"),
).sort();
const { ts, content } = analyze(
  join(repository.root, repository.project),
  repository.checkout,
  [],
);
const graph = new Graph("database/v0");
for (const path of paths.filter((path) =>
  /^(?:(?:apps|packages)\/[^/]+\/)?tests\/.*\.test\.ts$/.test(path),
)) {
  const file = ts.createSourceFile(
    path,
    content(path),
    ts.ScriptTarget.Latest,
    true,
  );
  if (parseError(file)) throw Error(`${path}: cannot parse tests`);
  const suite = path
    .replace(/^(?:apps|packages)\//, "")
    .replace(/(^|\/)tests\//, "$1")
    .slice(0, -8);
  graph.add(suite, "table", suite, path);
  for (const { failure, correction, legacy, node } of testCases(ts, file)) {
    const key = `${suite}::${failure}`;
    if (graph.entities.has(key))
      throw Error(`${path}: duplicate test ${failure}`);
    graph.add(key, "column", failure, node, {
      type: legacy
        ? `Legacy rationale: ${correction || "unrecorded"}`
        : correction,
      ...(legacy ? { legacy: true } : { failure, correction }),
      scope: suite.split("/")[0],
    });
    graph.link(suite, key, "contains", node);
  }
}
graph.emit();
