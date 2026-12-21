import type { Node } from "typescript";
type Evidence = Node | string;
type Data = Record<string, unknown>;
type Entity = { id: string; kind: string; data: Data; evidence: unknown[] };
export class Graph {
  entities = new Map<string, Entity & { label: string }>();
  relationships = new Map<string, Entity & { from: string; to: string }>();
  schema: string;
  constructor(schema = "architecture/v0") {
    this.schema = schema;
  }
  evidence(node?: Evidence) {
    if (!node) return [];
    if (typeof node === "string") return [{ kind: "file", source: node }];
    const file = node.getSourceFile();
    return [
      {
        kind: "file",
        source: file.fileName,
        location: {
          line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        },
      },
    ];
  }
  add(
    id: string,
    kind: string,
    label: string,
    node?: Evidence,
    data: Data = {},
  ) {
    if (!this.entities.has(id))
      this.entities.set(id, {
        id,
        kind,
        label,
        data,
        evidence: this.evidence(node),
      });
    return id;
  }
  link(
    from: string,
    to: string,
    kind: string,
    node?: Evidence,
    data: Data = {},
  ) {
    const id = `${kind}:${from}->${to}`;
    if (!this.relationships.has(id))
      this.relationships.set(id, {
        id,
        kind,
        from,
        to,
        data,
        evidence: this.evidence(node),
      });
  }
  emit() {
    console.log(
      JSON.stringify({
        protocolVersion: 0,
        schema: this.schema,
        entities: [...this.entities.values()],
        relationships: [...this.relationships.values()],
      }),
    );
  }
}
