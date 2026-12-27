import { testCases } from "../analysis/test-cases.ts";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { analyze, layer, parseError } from "../analysis/source.ts";
const staged = process.argv.includes("--staged");
const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8" });
const files = git("ls-files", "-z").split("\0").filter(Boolean);
const read = (path: string) =>
  staged ? git("show", ":" + path) : readFileSync(path, "utf8");
const renderer = ".github/projections/plane-sequence/renderer/";
const allowed = [
  /^\.github\/projections\/plane-sequence\/renderer\/(renderer\.json|index\.html|THIRD_PARTY_NOTICES\.txt)$/,
  /^\.(prettierignore|gitattributes)$/,
  /^(knip\.json|package\.json|tsconfig(\.base)?\.json|\.oxlintrc\.json|\.dependency-cruiser\.json|stryker\.config\.json|bun\.lock|\.editorconfig|\.gitignore|\.projections-bookmarks\.json|\.githooks\/pre-commit)$/,
  /^\.github\/(renovate\.json|zizmor\.yml|workflows\/[\w-]+\.ya?ml)$/,
  /^\.github\/projections\/[\w-]+\/(projection\.json|rules(\.test)?\.yaml)$/,
  /^(apps\/(web|server|cli)|packages\/(domain|application|protocol|ui|agent-client|local))\/(package|tsconfig)\.json$/,
  /^apps\/(cli\/src\/(agent|plane)\.ts|server\/src\/server\.ts|web\/(src\/index\.html|playwright\.config\.ts|tests\/[\w-]+\.test\.ts))$/,
  /^packages\/(domain|application|protocol|local|ui|agent-client)\/(src|tests)\/([\w-]+\/)*[\w.-]+\.ts$/,
  /^packages\/local\/src\/adapters\/t3\/(output|reply)\.json$/,
  /^packages\/ui\/(src\/browser\/(app\.css|tsconfig\.json))$/,
  /^tools\/(analysis|policy|projections|performance|regressions)\/[\w-]+\.ts$/,
  /^tests\/integration\/[\w.-]+\.ts$/,
];
const errors = [];
for (const path of files) {
  if (
    (path.endsWith(".css") && read(path).includes("/*")) ||
    (!path.startsWith(renderer) &&
      path.endsWith(".html") &&
      read(path).includes("<!--"))
  )
    errors.push(`${path}: avoid comments`);
  if (!allowed.some((pattern) => pattern.test(path)))
    errors.push(`${path}: outside the source layout`);
  if (
    /^(?:apps|packages|tests|tools)\//.test(path) &&
    /(?:\/Users\/|\/home\/)[^/\s]+\/|t3-thread:\/\/v2\/[\da-f]{8}-|[\w.%-]+@[\w.-]+\.[a-z]{2,}/i.test(
      read(path),
    )
  )
    errors.push(`${path}: replace personal identifiers with synthetic data`);
}
const root = process.cwd();
const { sources, imports, ts, walk } = analyze(root, root, files, read);
const rules = (
  Bun.YAML.parse(read(".github/projections/plane-boundaries/rules.yaml")) as {
    tables: { layers: { rows: { key: string; imports: string[] }[] } };
  }
).tables.layers.rows;
const layers = new Map(
  rules.map(({ key, imports }) => [key, new Set(imports)]),
);
for (const [path, file] of sources) {
  const owner = layer(path);

  for (const { target } of imports(file))
    if (
      !(
        path.includes("/tests/") &&
        (layer(target) === "runtime" ||
          target.startsWith(path.split("/tests/")[0] + "/"))
      ) &&
      owner !== layer(target) &&
      !layers.get(owner)?.has(layer(target))
    )
      errors.push(`${path}: ${owner} cannot import ${target}`);
}
for (const path of files.filter((path) => /\.[cm]?[jt]s$/.test(path))) {
  const file =
    sources.get(path) ??
    ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true);
  if (path.endsWith(".test.ts")) {
    const cases = [...testCases(ts, file)];
    if (!cases.length) errors.push(`${path}: no discoverable test cases`);
    for (const { failure, correction, legacy } of cases)
      if (legacy || !failure.trim() || !correction.trim())
        errors.push(`${path}: name the test “observed failure → correction”`);
  }
  if (parseError(file)) errors.push(`${path}: parse error`);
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
