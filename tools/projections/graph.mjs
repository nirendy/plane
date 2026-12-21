export class Graph {
  entities = new Map();
  relationships = new Map();
  constructor(schema = "architecture/v0") {
    this.schema = schema;
  }
  evidence(node) {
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
  add(id, kind, label, node, data = {}) {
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
  link(from, to, kind, node, data = {}) {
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
