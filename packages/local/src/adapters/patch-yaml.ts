import { isDeepStrictEqual } from "node:util";
import {
  isAlias,
  isMap,
  isNode,
  isScalar,
  isSeq,
  parseDocument,
  stringify,
  visit,
  type Node,
} from "yaml";

type Fields = Record<string, unknown>;
type Change =
  | { path: (string | number)[]; fields: Fields }
  | { remove: string; index: number }
  | { append: string; item: Fields };

function parse(text: string) {
  const doc = parseDocument(text, {
    prettyErrors: false,
    keepSourceTokens: true,
  });
  if (doc.errors.length || doc.warnings.length || !isMap(doc.contents))
    throw Error();
  const comments = [doc.commentBefore, doc.comment];
  visit(doc, {
    Node(key, node, path) {
      if (node.comment != null) comments.push(node.comment);
      if (node.commentBefore != null) comments.push(node.commentBefore);
      if (path.length > 64 || isAlias(node) || node.anchor || node.tag)
        throw Error();
      if (
        key === "key" &&
        (!isScalar(node) ||
          typeof node.value !== "string" ||
          ["<<", "__proto__", "constructor", "prototype"].includes(node.value))
      )
        throw Error();
    },
  });
  return { doc, comments };
}

export function patchYaml(text: string, plan: (data: Fields) => Change) {
  const { doc, comments } = parse(text);
  const original: Fields = doc.toJS();
  const change = plan(original);
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const edits: { start: number; end: number; value: string }[] = [];

  function insert(target: unknown, fields: Fields) {
    if ((!isMap(target) && !isSeq(target)) || !target.range) throw Error();
    const [start, end] = target.range;
    if (target.flow) {
      const encoded = JSON.stringify(fields);
      const value =
        (isMap(target) ? encoded.slice(1, -1) : encoded) +
        (target.items.length ? ", " : "");
      edits.push({ start: start + 1, end: start + 1, value });
      return;
    }
    const indent = " ".repeat(start - text.lastIndexOf("\n", start - 1) - 1);
    const block = stringify(isSeq(target) ? [fields] : fields, {
      lineWidth: 0,
      defaultStringType: "QUOTE_DOUBLE",
      defaultKeyType: "PLAIN",
    })
      .trimEnd()
      .split("\n")
      .map((line) => indent + line)
      .join(newline);
    const value = text[end - 1] === "\n" ? block + newline : newline + block;
    edits.unshift({ start: end, end, value });
  }

  function replace(node: Node, value: string) {
    if (!node.range) throw Error();
    const [start, end] = node.range;
    const before = text.slice(start, end);
    if (isScalar(node) && node.type?.startsWith("BLOCK")) {
      value += /^[>|][+\d-]*([ \t]*#[^\r\n]*)/.exec(before)?.[1] ?? "";
    } else if (!isScalar(node) && !isSeq(node)) throw Error();
    if (!before)
      value =
        (text[start - 1] === ":" ? " " : "") +
        value +
        (text[start] === "#" ? " " : "");
    if (before.endsWith("\n")) value += newline;
    edits.push({ start, end, value });
  }

  if ("remove" in change) {
    const { remove, index } = change;
    const list = doc.getIn([remove], true);
    if (!isSeq(list)) throw Error();
    const row = list.items[index];
    const tokens = list.srcToken;
    if (
      !isMap(row) ||
      !row.range ||
      !tokens ||
      (tokens.type !== "block-seq" && tokens.type !== "flow-collection")
    )
      throw Error();
    const [first, end] = row.range;
    if (tokens.type === "flow-collection") {
      const comma = (i: number) =>
        tokens.items[i]?.start.find((t) => t.type === "comma");
      const separator = comma(index + 1) ?? comma(index);
      if (separator)
        edits.push({
          start: separator.offset,
          end: separator.offset + 1,
          value: "",
        });
      edits.push({ start: first, end, value: "" });
    } else {
      const dash = tokens.items[index].start.find(
        (t) => t.type === "seq-item-ind",
      );
      if (!dash) throw Error();
      const start = text.lastIndexOf("\n", dash.offset - 1) + 1;
      const indent = text.slice(start, dash.offset);
      if (indent.trim()) throw Error();
      const empty =
        (indent || "  ") + "[]" + (text[end - 1] === "\n" ? newline : "");
      edits.push({ start, end, value: list.items.length === 1 ? empty : "" });
    }
    list.delete(index);
  } else if ("append" in change && doc.has(change.append)) {
    const target = doc.getIn([change.append], true);
    if (!isSeq(target)) throw Error();
    insert(target, change.item);
    const item = doc.createNode(change.item);
    if (target.flow) target.items.unshift(item);
    else target.add(item);
  } else {
    const { path, fields } =
      "append" in change
        ? { path: [], fields: { [change.append]: [change.item] } }
        : change;
    const target = doc.getIn(path, true);
    if (!isMap(target)) throw Error();
    const added: Fields = {};
    for (const [key, value] of Object.entries(fields)) {
      const full = [...path, key];
      const node = doc.getIn(full, true);
      if (isNode(node)) {
        if (isDeepStrictEqual(node.toJS(doc), value)) continue;
        replace(node, JSON.stringify(value));
      } else added[key] = value;
      doc.setIn(full, doc.createNode(value));
    }
    if (Object.keys(added).length) insert(target, added);
  }
  const result = edits
    .sort((a, b) => b.start - a.start || b.end - a.end)
    .reduce((s, e) => s.slice(0, e.start) + e.value + s.slice(e.end), text);
  const saved = parse(result);
  if (
    !isDeepStrictEqual(saved.doc.toJS(), doc.toJS()) ||
    (!("remove" in change) && !isDeepStrictEqual(saved.comments, comments))
  )
    throw Error();
  return result;
}
