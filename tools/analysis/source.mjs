import { createRequire } from "node:module";
import { readFileSync, lstatSync } from "node:fs";
import { resolve, posix } from "node:path";

export function analyze(root, checkout, files, read) {
  const ts = createRequire(resolve(checkout, "package.json"))("typescript");
  function content(path) {
    if (read) return read(path);
    const at = resolve(root, path);
    if (!lstatSync(at).isFile()) throw Error(path);
    return readFileSync(at, "utf8");
  }
  const sources = new Map();
  for (const name of [...files].sort()) {
    if (!/^src\/.*\.[jt]s$/.test(name)) continue;
    const file = ts.createSourceFile(
      name,
      content(name),
      ts.ScriptTarget.Latest,
      true,
    );
    if (file.parseDiagnostics.length)
      throw Error(`${name}: ${file.parseDiagnostics[0].messageText}`);
    sources.set(name, file);
  }
  function* walk(node) {
    yield node;
    for (const child of node.getChildren())
      if (child.getChildCount()) yield* walk(child);
      else yield child;
  }
  function* imports(file) {
    for (const node of walk(file)) {
      let spec;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
        spec = node.moduleSpecifier;
      else if (ts.isImportTypeNode(node)) spec = node.argument.literal;
      else if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          node.expression.getText() === "require")
      )
        spec = node.arguments[0];
      if (!spec) continue;
      if (!ts.isStringLiteralLike(spec))
        throw Error(`${file.fileName}: unresolved import`);
      const base = posix.join(posix.dirname(file.fileName), spec.text);
      const target = spec.text.startsWith(".")
        ? [base, base + ".ts", base + ".js", base + "/index.ts"].find((p) =>
            sources.has(p),
          )
        : spec.text;
      if (!target) throw Error(`${file.fileName}: missing ${spec.text}`);
      yield { node, target };
    }
  }
  return { ts, sources, walk, imports, content };
}
export function layer(path) {
  if (!path.startsWith("src/")) return "runtime";
  const name = path.split("/")[1];
  return name.endsWith(".ts") ? name.slice(0, -3) : name;
}
