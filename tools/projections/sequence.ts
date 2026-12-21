import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Node } from "typescript";
import { analyze } from "../analysis/source.ts";
import { Graph } from "./graph.ts";
const { repository: r } = JSON.parse(readFileSync(0, "utf8"));
const files: string[] = JSON.parse(readFileSync(r.files.file, "utf8"));
const { sources, ts, walk } = analyze(
  join(r.root, r.project),
  r.checkout,
  files,
);
const graph = new Graph();
const app = "packages/application/src/";
const workspace = app + "workspace.ts";
const queries = app + "coordination/queries.ts";
const delivery = app + "coordination/delivery.ts";
const server = "packages/local/src/server.ts";
const client = "packages/agent-client/src/client.ts";
let participantOrder = 0;
function actor(
  id: string,
  label: string,
  sublabel: string,
  type: string,
  path: string,
) {
  const order = participantOrder++;
  if (sources.has(path))
    graph.add(id, "participant", label, path, {
      order,
      sublabel,
      type,
    });
  return id;
}
const http = actor("http", "Local API", "HTTP", "frontend", server);
const work = actor(
  "workspace",
  "Workspace",
  "application",
  "backend",
  workspace,
);
const query = actor("queries", "Queries", "scoped reads", "backend", queries);
const database = actor(
  "store",
  "Sessions",
  "SQLite",
  "database",
  "packages/local/src/adapters/sqlite.ts",
);
const queue = actor(
  "delivery",
  "Delivery",
  "notifications",
  "messagebus",
  delivery,
);
const agent = actor("agent", "Agent", "linked session", "backend", client);
function find(path: string, match: (node: Node) => boolean) {
  const file = sources.get(path);
  if (file) for (const node of walk(file)) if (match(node)) return node;
  return undefined;
}
function call(path: string, name: string, scope?: string) {
  return find(path, (node) => {
    if (!ts.isCallExpression(node) || node.expression.getText() !== name)
      return false;
    if (!scope) return true;
    for (let parent = node.parent; parent; parent = parent.parent)
      if (ts.isFunctionDeclaration(parent) || ts.isMethodDeclaration(parent))
        return parent.name?.getText() === scope;
    return false;
  });
}
let order = 0;
function message(
  id: string,
  from: string,
  to: string,
  phase: string,
  label: string,
  node: Node | undefined,
  variant = "default",
) {
  order++;
  if (!node || !graph.entities.has(from) || !graph.entities.has(to)) return;
  graph.link(from, to, "message", node, { order, phase, label, variant }, id);
}
message(
  "edit",
  http,
  work,
  "Save",
  "change",
  call(server, "app.change"),
  "emphasis",
);
const save = find(
  workspace,
  (n) =>
    ts.isVariableDeclaration(n) &&
    n.name.getText() === "saved" &&
    !!n.initializer &&
    n.initializer.getText().startsWith("store("),
);
const deliver = call(workspace, "deliver", "saveEdit");
function persist() {
  message("save", work, database, "Save", "edit + signal", save, "emphasis");
}
function dispatch() {
  message("dispatch", work, queue, "Save", "deliver", deliver);
}
if (save && deliver && deliver.pos < save.pos) {
  dispatch();
  persist();
} else {
  persist();
  dispatch();
}
message(
  "notify",
  queue,
  agent,
  "Notify",
  "send to recipient",
  call(delivery, "send", "deliver"),
);
message(
  "queued",
  queue,
  work,
  "Notify",
  "queued · awaiting receipt",
  find(
    delivery,
    (n) =>
      ts.isBinaryExpression(n) &&
      n.left.getText() === "status" &&
      ts.isStringLiteral(n.right) &&
      n.right.text === "queued",
  ),
  "dashed",
);
message(
  "request",
  agent,
  http,
  "Read",
  "GET context",
  call(client, "fetch", "read"),
);
const reader = call(workspace, "sessionQueries") ? query : work;
const path = reader === work ? workspace : queries;
message("read", http, reader, "Read", "read scope", call(server, "app.read"));
const page = call(path, "changes.slice", "read");
if (page && ts.isCallExpression(page))
  message(
    "changes",
    reader,
    database,
    "Read",
    `changes · ${page.arguments[1]?.getText() ?? "all"} per page`,
    call(path, "storePort.changes", "read"),
  );
message(
  "context",
  reader,
  http,
  "Read",
  "scoped context",
  call(path, "context", "read"),
  "return",
);
message(
  "publish",
  agent,
  http,
  "Acknowledge",
  "POST publish",
  call(client, "save", "publish"),
);
message(
  "ack",
  http,
  work,
  "Acknowledge",
  "acknowledge",
  call(workspace, "acknowledge", "publish"),
  "security",
);
message(
  "store-report",
  work,
  database,
  "Acknowledge",
  "save report",
  call(workspace, "store", "publish"),
  "emphasis",
);
if (!graph.relationships.size) throw Error("No correction sequence found");
graph.emit();
