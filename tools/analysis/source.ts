import type * as TS from "typescript";
import { createRequire } from "node:module";
import { readFileSync, lstatSync } from "node:fs";
import { resolve, posix } from "node:path";

export function parseError(file: TS.SourceFile) {
  return (
    "parseDiagnostics" in file &&
    Array.isArray(file.parseDiagnostics) &&
    file.parseDiagnostics.length > 0
  );
}
export function analyze(
  root: string,
  checkout: string,
  files: string[],
  read?: (path: string) => string,
) {
  const ts: typeof TS = createRequire(resolve(checkout, "package.json"))(
    "typescript",
  );
  function content(path: string) {
    if (read) return read(path);
    const at = resolve(root, path);
    if (!lstatSync(at).isFile()) throw Error(path);
    return readFileSync(at, "utf8");
  }
  const sources = new Map<string, TS.SourceFile>();
  const entries = new Map<string, string>();
  const workspaces = new Map<
    string,
    { name: string; dependencies: Set<string> }
  >();
  for (const path of files.filter((path) =>
    /^(apps|packages)\/[^/]+\/package\.json$/.test(path),
  )) {
    const manifest: {
      name: string;
      exports?: Record<string, string>;
      dependencies?: Record<string, string>;
    } = JSON.parse(content(path));
    const dir = posix.dirname(path);
    workspaces.set(dir, {
      name: manifest.name,
      dependencies: new Set(Object.keys(manifest.dependencies ?? {})),
    });
    for (const [key, target] of Object.entries(manifest.exports ?? {}))
      entries.set(manifest.name + key.slice(1), posix.join(dir, target));
  }

  for (const name of [...files].sort()) {
    if (
      !/^(apps|packages)\/[^/]+\/(src|tests)\/.*\.ts$/.test(name) ||
      (!read && name.includes("/tests/"))
    )
      continue;
    const file = ts.createSourceFile(
      name,
      content(name),
      ts.ScriptTarget.Latest,
      true,
    );
    if (parseError(file)) throw Error(`${name}: parse error`);
    sources.set(name, file);
  }
  function* walk(node: TS.Node): Generator<TS.Node> {
    yield node;
    for (const child of node.getChildren())
      if (child.getChildCount()) yield* walk(child);
      else yield child;
  }
  function* imports(file: TS.SourceFile) {
    for (const node of walk(file)) {
      let spec;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
        spec = node.moduleSpecifier;
      else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
        spec = node.argument.literal;
      else if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          node.expression.getText() === "require")
      )
        spec = node.arguments[0];
      if (!spec) continue;
      if (!ts.isStringLiteralLike(spec))
        throw Error(`${file.fileName}: unresolved import`);
      const owner = file.fileName.split("/").slice(0, 2).join("/");
      if (spec.text.startsWith("@plane/")) {
        const name = spec.text.split("/").slice(0, 2).join("/");
        const target = entries.get(spec.text);
        if (
          !target ||
          !sources.has(target) ||
          !workspaces.get(owner)?.dependencies.has(name)
        )
          throw Error(
            `${file.fileName}: undeclared dependency or private export ${spec.text}`,
          );
        yield { node, target, specifier: spec.text };
        continue;
      }
      const base = posix.join(posix.dirname(file.fileName), spec.text);
      const target = spec.text.startsWith(".")
        ? [
            base,
            base + ".ts",
            base.replace(/\.js$/, ".ts"),
            base + "/index.ts",
          ].find((p) => sources.has(p))
        : spec.text;
      if (spec.text.startsWith(".") && !base.startsWith(owner + "/"))
        throw Error(`${file.fileName}: use workspace exports`);
      if (!target) throw Error(`${file.fileName}: missing ${spec.text}`);
      yield { node, target, specifier: spec.text };
    }
  }
  return {
    ts,
    sources,
    walk,
    imports,
    content,
    entries: new Map(
      [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
    workspaces,
  };
}
export function layer(path: string) {
  if (path.startsWith("packages/local/tests/")) return "local-tests";
  if (path.startsWith("packages/local/src/adapters/")) return "adapters";
  if (path.startsWith("packages/ui/src/browser/")) return "ui";
  if (path === "packages/ui/src/assets.ts") return "assets";
  if (/^(apps|packages)\//.test(path)) return path.split("/")[1];
  return "runtime";
}
