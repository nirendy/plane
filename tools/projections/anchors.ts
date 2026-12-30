import { readFileSync } from "node:fs";
import { join } from "node:path";
import { analyze } from "../analysis/source.ts";
import { Graph } from "./graph.ts";
const { repository: r } = JSON.parse(readFileSync(0, "utf8"));
const files: string[] = JSON.parse(readFileSync(r.files.file, "utf8"));
const { sources, ts, walk, content } = analyze(
  join(r.root, r.project),
  r.checkout,
  files,
);
const graph = new Graph();
const example = "packages/local/tests/anchors.test.ts",
  server = "packages/local/src/server.ts",
  db = "packages/local/src/adapters/sqlite.ts",
  resolver = "packages/local/src/adapters/t3/anchors.ts";
if (!files.includes(example) && !files.includes(resolver)) {
  graph.emit();
  process.exit(0);
}
if (files.includes(example))
  sources.set(
    example,
    ts.createSourceFile(
      example,
      content(example),
      ts.ScriptTarget.Latest,
      true,
    ),
  );
for (const [id, label, sublabel, type, path] of [
  ["person", "You", "new conversation", "frontend", example],
  ["map", "Plane", "focus history", "backend", db],
  ["t3", "T3", "run history", "database", resolver],
  ["index", "Anchors", "read only", "backend", server],
  ["fh", "Freehand", "saved prompts", "database", resolver],
])
  if (sources.has(path))
    graph.add(id, "participant", label, path, {
      order: graph.entities.size,
      sublabel,
      type,
    });
function step(
  id: string,
  from: string,
  to: string,
  label: string,
  path: string,
  marker: string,
  phase: string,
  variant = "default",
) {
  const file = sources.get(path);
  if (!file || !graph.entities.has(from) || !graph.entities.has(to)) return;
  for (const node of walk(file)) {
    const hit = ts.isPropertyAccessExpression(node)
      ? node.getText() === marker
      : ts.isStringLiteralLike(node) && node.text.includes(marker);
    if (!hit) continue;
    graph.link(
      from,
      to,
      "message",
      node,
      { order: graph.relationships.size + 1, phase, variant, label },
      id,
    );
    return;
  }
}
const scenario = sources.get(example);
if (!scenario) throw Error("Missing train trip example");
let phase = "Main path";
for (const node of walk(scenario)) {
  if (!ts.isCallExpression(node)) continue;
  const name = node.expression.getText(),
    arg = node.arguments[0];
  if (name === "edit" && ts.isObjectLiteralExpression(arg)) {
    const kind = arg.properties.find(
      (p) => ts.isPropertyAssignment(p) && p.name.getText() === "type",
    );
    if (
      !kind ||
      !ts.isPropertyAssignment(kind) ||
      !ts.isStringLiteral(kind.initializer)
    )
      continue;
    const action = kind.initializer.text;
    if (action === "add") phase = "Detour";
    if (action === "focus") phase = "Return";
    const label =
      action === "create"
        ? "Link a new map"
        : action === "add"
          ? "Add bike question"
          : "Refocus on route";
    graph.link(
      "person",
      "map",
      "message",
      node,
      {
        order: graph.relationships.size + 1,
        phase,
        label,
        variant: "emphasis",
      },
      action,
    );
  }
  if (name === "turn" && ts.isStringLiteral(arg)) {
    const local = node.arguments[1]?.kind === ts.SyntaxKind.TrueKeyword;
    graph.link(
      "person",
      "t3",
      "message",
      node,
      {
        order: graph.relationships.size + 1,
        phase,
        label: local ? "History · local only" : arg.text,
        variant: "default",
      },
      local ? "local" : `prompt-${phase.replaceAll(" ", "-")}`,
    );
  }
}
step(
  "read",
  "person",
  "index",
  "GET /api/anchors",
  server,
  "/api/anchors",
  "Resolve",
);
step(
  "marks",
  "index",
  "map",
  "Latest focus at run start",
  resolver,
  "focus.findLast",
  "Resolve",
);
step(
  "runs",
  "index",
  "t3",
  "Run time + native session",
  resolver,
  "FROM orchestration_v2_projection_runs",
  "Resolve",
);
step(
  "items",
  "index",
  "fh",
  "Unique prompt + exact text",
  resolver,
  "data.positions.get",
  "Resolve",
);
step(
  "result",
  "index",
  "person",
  "Main 0 · Bikes 2 · Main 4",
  example,
  "matched",
  "Resolve",
  "return",
);
if (graph.relationships.size !== 12)
  throw Error("Incomplete train trip sequence");
graph.emit();
