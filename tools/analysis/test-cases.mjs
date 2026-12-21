export function* testCases(ts, file) {
  function evaluate(node, bindings) {
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isIdentifier(node) && bindings.has(node.text))
      return bindings.get(node.text);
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
  function* visit(node, bindings) {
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
      const [what, ...rest] = title.split(" — ");
      yield { node, what, why: rest.join(" — ") };
      return;
    }
    const children = [];
    ts.forEachChild(node, (child) => {
      children.push(child);
    });
    for (const child of children) yield* visit(child, bindings);
  }
  yield* visit(file, new Map());
}
