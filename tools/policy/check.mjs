import { testCases } from "../analysis/test-cases.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { analyze, layer } from "../analysis/source.mjs";
const staged = process.argv.includes("--staged");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const files = git("ls-files", "-z").split("\0").filter(Boolean);
const read = (path) =>
  staged ? git("show", ":" + path) : readFileSync(path, "utf8");
const allowed = [
  /^(knip\.json|package\.json|tsconfig\.json|bun\.lock|\.editorconfig|\.gitignore|\.projections-bookmarks\.json|\.githooks\/pre-commit)$/,
  /^\.github\/workflows\/[\w-]+\.ya?ml$/,
  /^\.github\/projections\/[\w-]+\/(projection\.json|rules(\.test)?\.yaml)$/,
  /^src\/(domain|application|adapters)(\/[\w-]+)+\.ts$/,
  /^src\/(agent|server)\.ts$/,
  /^src\/adapters\/t3\/(output|reply)\.json$/,
  /^src\/web\/[\w-]+\.(js|html|css)$/,
  /^tools\/(analysis|policy|projections|performance)\/[\w-]+\.mjs$/,
  /^tests\/(domain|application|adapters|integration|ui)\/[\w-]+\.test\.ts$/,
  /^tests\/ui\/bundle\.js$/,
  /^fixtures\/path-v1\.json$/,
];
const errors = [];
for (const path of files) {
  if (
    (path.endsWith(".css") && read(path).includes("/*")) ||
    (path.endsWith(".html") && read(path).includes("<!--"))
  )
    errors.push(`${path}: avoid comments`);
  if (!allowed.some((pattern) => pattern.test(path)))
    errors.push(`${path}: outside the source layout`);
  if (
    /^(?:src|tests|tools|fixtures)\//.test(path) &&
    /(?:\/Users\/|\/home\/)[^/\s]+\/|t3-thread:\/\/v2\/[\da-f]{8}-|[\w.%-]+@[\w.-]+\.[a-z]{2,}/i.test(
      read(path),
    )
  )
    errors.push(`${path}: replace personal identifiers with synthetic data`);
}
const root = process.cwd();
const { sources, imports, ts, walk } = analyze(root, root, files, read);
const rules = Bun.YAML.parse(
  read(".github/projections/plane-boundaries/rules.yaml"),
).tables.layers.rows;
const layers = new Map(
  rules.map(({ key, imports }) => [key, new Set(imports)]),
);
for (const [path, file] of sources) {
  const owner = layer(path);
  for (const { target } of imports(file))
    if (owner !== layer(target) && !layers.get(owner)?.has(layer(target)))
      errors.push(`${path}: ${owner} cannot import ${target}`);
}
for (const path of files.filter((path) => /\.[cm]?[jt]s$/.test(path))) {
  const file =
    sources.get(path) ??
    ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true);
  if (path.endsWith(".test.ts")) {
    const cases = [...testCases(ts, file)];
    if (!cases.length) errors.push(`${path}: no discoverable test cases`);
    for (const { what, why } of cases)
      if (!what.trim() || !why.trim())
        errors.push(`${path}: name the test “behavior — why it matters”`);
  }
  if (file.parseDiagnostics.length) errors.push(`${path}: parse error`);
  for (const node of walk(file)) {
    if (
      ts.getLeadingCommentRanges(file.text, node.pos)?.length ||
      ts.getTrailingCommentRanges(file.text, node.end)?.length
    ) {
      errors.push(`${path}: express intent in names and types, not comments`);
      break;
    }
  }
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
}
