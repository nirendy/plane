import type * as TS from "typescript";
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { analyze, layer } from "../analysis/source.ts";
import { Graph } from "./graph.ts";
const { projection, repository: r } = JSON.parse(readFileSync(0, "utf8"));
const files: string[] = JSON.parse(readFileSync(r.files.file, "utf8")).sort();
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
      !/^(apps|packages|tools|tests|\.github|\.githooks)\//.test(path) &&
      ![
        "knip.json",
        ".oxlintrc.json",
        ".dependency-cruiser.json",
        "stryker.config.json",
        "tsconfig.base.json",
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
  function unit(path: string) {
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
    if (view === "views" && layer(path) !== "ui") continue;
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
  const types = new Map<string, TS.TypeNode | TS.InterfaceDeclaration>();
  function row(table: string, label: string, type: string, node: TS.Node) {
    const id = table + "::" + label;
    g.add(id, "column", label, node, { type: type.replace(/\s+/g, " ") });
    g.link(table, id, "contains", node);
  }
  for (const [path, file] of sources) {
    if (["protocol", "domain"].includes(view) && layer(path) !== view) continue;
    for (const item of file.statements) {
      if (
        !(
          ts.isFunctionDeclaration(item) ||
          ts.isInterfaceDeclaration(item) ||
          ts.isTypeAliasDeclaration(item) ||
          ts.isClassDeclaration(item)
        ) ||
        !item.name ||
        !item.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      )
        continue;
      const name = item.name.text;
      if (!ts.isTypeAliasDeclaration(item) && !ts.isInterfaceDeclaration(item))
        continue;
      types.set(name, ts.isTypeAliasDeclaration(item) ? item.type : item);
      g.add(name, "table", name, item);
    }
  }
  for (const [name, type] of types) {
    const entries =
      ts.isInterfaceDeclaration(type) || ts.isTypeLiteralNode(type)
        ? type.members
        : ts.isIntersectionTypeNode(type)
          ? type.types.flatMap<TS.Node>((part) =>
              ts.isTypeLiteralNode(part) ? [...part.members] : [part],
            )
          : ts.isUnionTypeNode(type)
            ? type.types
            : [type];
    for (const member of entries) {
      const field =
        ts.isPropertySignature(member) || ts.isMethodSignature(member)
          ? member.name.getText()
          : (tag(member) ?? member.getText());
      row(
        name,
        field,
        (ts.isPropertySignature(member) && member.type
          ? member.type
          : member
        ).getText(),
        member,
      );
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
function tag(member: TS.Node) {
  if (!ts.isTypeLiteralNode(member)) return;
  const prop = member.members.find((m) => m.name?.getText() === "type");
  if (
    prop &&
    ts.isPropertySignature(prop) &&
    prop.type &&
    ts.isLiteralTypeNode(prop.type) &&
    ts.isStringLiteral(prop.type.literal)
  )
    return prop.type.literal.text;
  return undefined;
}
function actions() {
  const g = new Graph();
  const handlers: [string, string, TS.Node][] = [];
  for (const [path, file] of sources) {
    if (!["application", "domain"].includes(layer(path))) continue;
    for (const node of walk(file)) {
      if (
        ts.isTypeAliasDeclaration(node) &&
        ts.isUnionTypeNode(node.type) &&
        ["Action", "FlowAction"].includes(node.name.text)
      )
        for (const member of node.type.types) {
          const action = tag(member);
          if (action)
            g.add(action, "request", action, member, {
              hasHandler: false,
              payload: member.getText().replace(/\s+/g, " "),
            });
        }
      if (
        ts.isCaseClause(node) &&
        ts.isStringLiteral(node.expression) &&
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
    g.entities.get(action)!.data.hasHandler = true;
    g.add(path, "module", posix.basename(path), path);
    g.link(action, path, "handled-by", node);
  }
  return g;
}
const extract: Record<string, () => Graph> = {
  map: structure,
  boundaries: dependencies,
  views: dependencies,
  domain: cards,
  actions,
  protocol: cards,
};
extract[view]().emit();
