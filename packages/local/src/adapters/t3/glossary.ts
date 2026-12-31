import { Database } from "bun:sqlite";
import { posix } from "node:path";
import { statePath } from "./activity";

type Tool = {
  at: string;
  tool: string | null;
  input: string;
  cwd: string | null;
};
type Catalog = {
  files: Set<string>;
  space: string;
  lookups: Record<string, string>;
};

function fileIn(text: string, catalog: Catalog, cwd: string | null) {
  if (text.split("/").includes("..") || /[\\$*?`]/.test(text)) return;
  if (catalog.files.has(text)) return text;
  const path = posix.resolve(cwd ?? "/", text);
  const marker = `/${catalog.space.toLowerCase()}/`;
  const start = path.toLowerCase().lastIndexOf(marker);
  if (start < 0) return;
  const file = path.slice(start + marker.length);
  return catalog.files.has(file) ? file : undefined;
}

const token = /"(?:\\.|[^"\\])*"|'[^']*'|&&|\|\||[;|\n]|[^\s;|&'"`]+/g;
const unquote = (s: string) => s.replace(/^(['"])(.*)\1$/s, "$2");
function commands(input: string) {
  const shell = /^\S*sh\s+-\w*c\s+(["'])(.*)\1$/s.exec(input);
  const command = shell ? shell[2].replace(/\\"/g, '"') : input;
  if (command.length > 65536 || command.includes("<<") || command.includes("`"))
    return [];
  const parts: string[][] = [[]];
  for (const [word] of command.matchAll(token)) {
    if (word === "||" || word === "&&" || word.startsWith("#")) return [];
    if (/^[;|\n]$/.test(word)) parts.push([]);
    else parts.at(-1)!.push(unquote(word));
  }
  if (
    parts.some(([name]) =>
      /^(?:exit|return|exec|if|then|else|elif|for|case|while|until|function|trap|eval|break|continue|false)$/.test(
        name,
      ),
    )
  )
    return [];
  return parts;
}

function reads(
  [program, ...args]: string[],
  catalog: Catalog,
  cwd: string | null,
) {
  const name = posix.basename(program ?? "");
  if (args.includes("--help") || args.includes("-h")) return [];
  for (const [prefix, book] of Object.entries(catalog.lookups)) {
    const words = prefix.split(" ");
    if (
      catalog.files.has(book) &&
      args.length >= words.length &&
      words.every((word, i) => word === (i === 0 ? name : args[i - 1])) &&
      !args.some((s) => s.startsWith("--root"))
    )
      return [book];
  }
  if (name === "sb") {
    const space = args.findIndex((s) => s === "-s" || s === "--space");
    if (
      space < 0 ||
      args[space + 1] !== catalog.space ||
      args.some((s) => s.startsWith("--url"))
    )
      return [];
    args.splice(space, 2);
    if (args[0] !== "fs" || args[1] !== "read") return [];
    return args.slice(2).filter((path) => catalog.files.has(path));
  }
  if (
    !["cat", "less", "head", "tail", "bat", "sed", "grep", "rg"].includes(
      name,
    ) ||
    args.some((s) => s.includes(">"))
  )
    return [];
  if (["sed", "grep", "rg"].includes(name)) {
    if (
      args.some(
        (s) => (name === "sed" && s.startsWith("-i")) || s === "--files",
      )
    )
      return [];
    args = args.slice(args.findIndex((s) => !s.startsWith("-")) + 1);
  }
  return args.flatMap((path) => fileIn(path, catalog, cwd) ?? []);
}

function opened({ input, tool, cwd }: Tool, catalog: Catalog) {
  if (!tool)
    return commands(input).flatMap((parts) => reads(parts, catalog, cwd));
  try {
    const args = JSON.parse(input) as Record<string, string>;
    const path = args.file_path ?? args.path ?? args.filePath;
    if (typeof path !== "string") return [];
    const file = fileIn(path, catalog, cwd);
    return file ? [file] : [];
  } catch {
    return [];
  }
}

export function glossaryReads(
  thread: string,
  catalog: Catalog,
  messages: string[],
  path = statePath(),
) {
  const db = new Database(path, { readonly: true });
  try {
    const tools = db
      .query<Tool, [string, string, string]>(
        `SELECT coalesce(json_extract(i.payload_json,'$.startedAt'),i.updated_at) AS "at",
      json_extract(i.payload_json,'$.toolName') tool,json_extract(i.payload_json,'$.input') input,
      json_extract(i.payload_json,'$.cwd') cwd
      FROM orchestration_v2_projection_turn_items i JOIN orchestration_v2_projection_threads t ON t.thread_id=i.thread_id
      JOIN orchestration_v2_projection_runs r ON i.run_id=r.run_id AND i.thread_id=r.thread_id
      WHERE i.thread_id=? AND json_extract(r.payload_json,'$.userMessageId') IN (SELECT value FROM json_each(?)) AND t.archived_at IS NULL AND t.deleted_at IS NULL AND i.status='completed'
      AND i.type IN ('command_execution','dynamic_tool') AND i.updated_at>=t.created_at
      AND (input LIKE '%glossary%' OR EXISTS (SELECT 1 FROM json_each(?) WHERE instr(input,value)>0) OR cwd LIKE '%/glossary')
      AND coalesce(json_extract(i.payload_json,'$.isError'),0)=0
      AND json_extract(i.payload_json,'$.error') IS NULL
      AND coalesce(json_extract(i.payload_json,'$.sourceThreadId'),i.thread_id)=i.thread_id
      AND coalesce(json_extract(i.payload_json,'$.exitCode'),0)=0
      AND (i.type='command_execution' OR lower(tool) IN ('read','read_file','readfile','functions.read'))
      ORDER BY i.ordinal DESC LIMIT 256`,
      )
      .all(
        thread,
        JSON.stringify(messages),
        JSON.stringify(
          Object.keys(catalog.lookups).map((name) => name.split(" ")[0]),
        ),
      );
    return tools
      .reverse()
      .flatMap((row) =>
        typeof row.input === "string"
          ? opened(row, catalog).map((book) => ({ at: row.at, book }))
          : [],
      );
  } finally {
    db.close();
  }
}
