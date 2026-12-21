import type * as TS from "typescript";
type Bindings = Map<string, string | boolean>;
export function* testCases(ts: typeof TS, file: TS.SourceFile) {
  function evaluate(node: TS.Node, bindings: Bindings): string | boolean {
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isIdentifier(node) && bindings.has(node.text))
      return bindings.get(node.text)!;
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (ts.isConditionalExpression(node))
      return evaluate(
        evaluate(node.condition, bindings) ? node.whenTrue : node.whenFalse,
        bindings,
      );
    if (ts.isTemplateExpression(node))
      return (
        node.head.text +
        node.templateSpans
          .map(
            (span) =>
              String(evaluate(span.expression, bindings)) + span.literal.text,
          )
          .join("")
      );
    throw Error(
      `${file.fileName}: use a literal test name or a finite table of cases`,
    );
  }
  function* visit(
    node: TS.Node,
    bindings: Bindings,
  ): Generator<{
    node: TS.Node;
    failure: string;
    correction: string;
    legacy: boolean;
  }> {
    if (ts.isForOfStatement(node)) {
      let array = node.expression;
      if (ts.isAsExpression(array)) array = array.expression;
      if (
        ts.isArrayLiteralExpression(array) &&
        ts.isVariableDeclarationList(node.initializer)
      ) {
        const name = node.initializer.declarations[0].name.getText();
        for (const value of array.elements) {
          const mapped = new Map(bindings);
          mapped.set(name, evaluate(value, bindings));
          yield* visit(node.statement, mapped);
        }
        return;
      }
    }
    if (ts.isCallExpression(node) && node.expression.getText() === "test") {
      const title = evaluate(node.arguments[0], bindings);
      if (typeof title !== "string") throw Error("Expected test title");
      const legacy = !title.includes(" → ");
      const separator = legacy ? " — " : " → ";
      const [failure, ...rest] = title.split(separator);
      yield { node, failure, correction: rest.join(separator), legacy };
      return;
    }
    const children: TS.Node[] = [];
    ts.forEachChild(node, (child) => {
      children.push(child);
    });
    for (const child of children) yield* visit(child, bindings);
  }
  yield* visit(file, new Map());
}
