import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { analyze, layer } from "../analysis/source.mjs";
import { Graph } from "./graph.mjs";
const { projection, repository: r } = JSON.parse(readFileSync(0, "utf8"));
const files = JSON.parse(readFileSync(r.files.file, "utf8")).sort();
const { ts, sources, walk, imports, content } = analyze(
  join(r.root, r.project),
  r.checkout,
  files,
);
const view = projection.id.slice("plane-".length);
function structure() {
  const g = new Graph("treemap/v0");
  for (const path of files) {
    if (
      !/^(src|tools|tests|fixtures|\.github|\.githooks)\//.test(path) &&
      ![
        "knip.json",
        "package.json",
        "tsconfig.json",
        ".editorconfig",
        ".gitignore",
        "bun.lock",
        ".projections-bookmarks.json",
      ].includes(path)
    )
      continue;
    const text = content(path);
    g.add(
      path,
      path.includes("/") ? path.split("/")[0].replace(/^\./, "") : "config",
      posix.basename(path),
      path,
      { value: text.trimEnd().split("\n").length },
    );
    for (let child = path; child !== "."; child = posix.dirname(child)) {
      const parent = posix.dirname(child);
      g.add(
        parent,
        "folder",
        parent === "." ? "Plane" : posix.basename(parent),
      );
      g.link(parent, child, "contains");
    }
  }
  return g;
}
function dependencies() {
  const g = new Graph();
  function unit(path) {
    const name = view === "boundaries" ? layer(path) : path;
    return g.add(
      name,
      view === "boundaries" ? "layer" : "module",
      posix.basename(name),
      sources.has(path) ? path : undefined,
      { name },
    );
  }
  for (const [path, file] of sources) {
    if (view === "views" && layer(path) !== "web") continue;
    const from = unit(path);
    for (const { target, node } of imports(file)) {
      if (view === "views" && !sources.has(target)) continue;
      const to = unit(target);
      if (from !== to) g.link(from, to, "depends-on", node);
    }
  }
  return g;
}
function cards() {
  const g = new Graph("database/v0");
  const types = new Map();
  function row(table, label, type, node) {
    const id = table + "::" + label;
    g.add(id, "column", label, node, { type: type.replace(/\s+/g, " ") });
    g.link(table, id, "contains", node);
  }
  for (const [path, file] of sources) {
    if (view === "domain" && layer(path) !== "domain") continue;
    for (const item of file.statements) {
      if (
        !item.name ||
        !item.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      )
        continue;
      const name = item.name.text;
      if (view === "interfaces") {
        if (layer(path) === "web") continue;
        g.add(path, "table", posix.basename(path), path);
        row(
          path,
          name,
          ts.isFunctionDeclaration(item)
            ? item.getText().split(item.body?.getText() ?? "\0")[0]
            : ts.SyntaxKind[item.kind],
          item,
        );
        continue;
      }
      if (!ts.isTypeAliasDeclaration(item) && !ts.isInterfaceDeclaration(item))
        continue;
      types.set(name, item.type ?? item);
      g.add(name, "table", name, item);
    }
  }
  for (const [name, type] of types) {
    const entries = type.members ?? type.types ?? [type];
    for (const member of entries) {
      const field =
        member.name?.getText() ??
        member.members?.find((m) => m.name?.getText() === "type")?.type?.literal
          ?.text ??
        member.getText();
      row(name, field, (member.type ?? member).getText(), member);
      for (const n of walk(member))
        if (ts.isTypeReferenceNode(n)) {
          const target = n.typeName.getText();
          if (types.has(target) && target !== name)
            g.link(name, target, "relation", n, { columns: [field] });
        }
    }
  }
  return g;
}
function actions() {
  const g = new Graph();
  const handlers = [];
  for (const [path, file] of sources) {
    if (!["application", "domain"].includes(layer(path))) continue;
    for (const node of walk(file)) {
      if (
        ts.isTypeAliasDeclaration(node) &&
        ["Action", "FlowAction"].includes(node.name.text)
      )
        for (const member of node.type.types) {
          const tag = member.members?.find((m) => m.name.getText() === "type")
            ?.type.literal?.text;
          if (tag)
            g.add(tag, "request", tag, member, {
              hasHandler: false,
              payload: member.getText().replace(/\s+/g, " "),
            });
        }
      if (
        ts.isCaseClause(node) &&
        node.parent.parent.expression.getText() === "a.type"
      )
        handlers.push([node.expression.text, path, node]);
      if (
        ts.isBinaryExpression(node) &&
        node.left.getText() === "a.type" &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
        ts.isStringLiteral(node.right)
      )
        handlers.push([node.right.text, path, node]);
    }
  }
  for (const [action, path, node] of handlers) {
    if (!g.entities.has(action)) continue;
    g.entities.get(action).data.hasHandler = true;
    g.add(path, "module", posix.basename(path), path);
    g.link(action, path, "handled-by", node);
  }
  return g;
}
function protocol() {
  const g = new Graph("database/v0");
  for (const path of files.filter((p) =>
    /^src\/adapters\/t3\/.*\.json$/.test(p),
  )) {
    const schema = JSON.parse(content(path));
    function record(id, obj) {
      g.add(id, "table", id, path);
      for (const [field, value] of Object.entries(obj.properties ?? {})) {
        const key = `${id}::${field}`;
        g.add(key, "column", field, path, {
          type: JSON.stringify(
            value.enum ?? value.type ?? value.$ref ?? "unknown",
          ),
          required: obj.required?.includes(field) ?? false,
        });
        g.link(id, key, "contains");
        const sub = value.items ?? value;
        if (sub.properties) {
          const child = id + "." + field;
          record(child, sub);
          g.link(id, child, "relation", path, { columns: [field] });
        }
      }
    }
    record(posix.basename(path, ".json"), schema);
  }
  return g;
}
const extract = {
  map: structure,
  boundaries: dependencies,
  views: dependencies,
  domain: cards,
  interfaces: cards,
  actions,
  protocol,
};
extract[view]().emit();
