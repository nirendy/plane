import type * as TS from "typescript";
import { readFileSync } from "node:fs";
import { join, resolve, relative } from "node:path";
import { analyze } from "../analysis/source.ts";
import { Graph } from "./graph.ts";
const { repository: r } = JSON.parse(readFileSync(0, "utf8"));
const files: string[] = JSON.parse(readFileSync(r.files.file, "utf8")).sort();
const { ts, sources, imports, entries } = analyze(
  join(r.root, r.project),
  r.checkout,
  files,
);
const options: TS.CompilerOptions = {
  strict: true,
  types: ["bun"],
  typeRoots: [resolve(r.checkout, "node_modules/@types")],
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.Preserve,
};
const host = ts.createCompilerHost(options);
const read = host.getSourceFile.bind(host);
const vendor = resolve(r.checkout, "node_modules") + "/";
const modules = new Map<string, Map<string, string>>();
for (const [path, file] of sources)
  modules.set(
    path,
    new Map(
      [...imports(file)].map(({ specifier, target }) => [specifier, target]),
    ),
  );
host.getSourceFile = (name, language) =>
  sources.get(name) ??
  (name.startsWith(vendor) ? read(name, language) : undefined);
host.resolveModuleNames = (names, from) =>
  names.map((name) => {
    if (from.startsWith(vendor))
      return ts.resolveModuleName(name, from, options, host).resolvedModule;
    const path = modules
      .get(relative(host.getCurrentDirectory(), from))
      ?.get(name);
    return path && sources.has(path)
      ? { resolvedFileName: path, extension: ts.Extension.Ts }
      : undefined;
  });
const checker = ts
  .createProgram([...sources.keys()], options, host)
  .getTypeChecker();
const g = new Graph("database/v0");
const flags =
  ts.TypeFormatFlags.NoTruncation |
  ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;
function row(table: string, label: string, signature: string, node: TS.Node) {
  const id = g.add(`${table}::${label}`, "column", label, node, {
    type: signature.replace(/\s+/g, " "),
  });
  g.link(table, id, "contains", node);
}
function operation(
  table: string,
  label: string,
  sig: TS.Signature,
  seen = new Set<TS.Signature>(),
) {
  const node = sig.getDeclaration();
  if (!node || seen.has(sig)) return;
  const result = sig.getReturnType();
  const resolved = checker.getNonNullableType(
    checker.getAwaitedType(result) ?? result,
  );
  const methods = resolved.getProperties().flatMap((prop) => {
    const decl = prop.valueDeclaration;
    if (!decl || !sources.has(decl.getSourceFile().fileName)) return [];
    return checker
      .getTypeOfSymbolAtLocation(prop, decl)
      .getCallSignatures()
      .map((call) => ({ name: prop.name, call }));
  });
  const signature = checker.signatureToString(
    sig,
    node,
    flags,
    ts.SignatureKind.Call,
  );
  row(table, label, signature, node);
  for (const { name, call } of methods)
    operation(table, `${label}.${name}`, call, new Set(seen).add(sig));
}
for (const [entry, path] of entries) {
  const file = sources.get(path);
  if (!file) throw Error(`Missing public entry ${entry}: ${path}`);
  const module = checker.getSymbolAtLocation(file);
  const exposedAdapters: string[] = path.includes("/adapters/") ? [path] : [];
  g.add(entry, "table", entry, path, { source: path, exposedAdapters });
  if (!module) continue;
  for (const exported of checker.getExportsOfModule(module)) {
    const symbol =
      exported.flags & ts.SymbolFlags.Alias
        ? checker.getAliasedSymbol(exported)
        : exported;
    const node = symbol.valueDeclaration ?? symbol.declarations?.[0];
    if (!node) continue;
    if (node.getSourceFile().fileName.includes("/adapters/"))
      exposedAdapters.push(exported.name);
    const type = checker.getTypeOfSymbolAtLocation(symbol, node);
    const calls = type.getCallSignatures();
    if (calls.length)
      calls.forEach((sig, i) =>
        operation(entry, exported.name + (i ? `#${i + 1}` : ""), sig),
      );
    else
      row(
        entry,
        exported.name,
        ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)
          ? node.getText()
          : checker.typeToString(type, node, flags),
        node,
      );
  }
}
g.emit();
