import * as ts from "typescript";

/**
 * Utility functions for traversing and analyzing TypeScript AST
 */

export function findNodeByKind(node: ts.Node, kind: ts.SyntaxKind): ts.Node | undefined {
  let found: ts.Node | undefined;

  function visit(node: ts.Node) {
    if (node.kind === kind && !found) {
      found = node;
      return;
    }
    ts.forEachChild(node, visit);
  }

  visit(node);
  return found;
}

export function findAllNodesByKind(node: ts.Node, kind: ts.SyntaxKind): ts.Node[] {
  const found: ts.Node[] = [];

  function visit(node: ts.Node) {
    if (node.kind === kind) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  }

  visit(node);
  return found;
}

export function getNodeText(node: ts.Node, sourceFile: ts.SourceFile): string {
  return node.getText(sourceFile);
}

export function getNodeLineNumber(node: ts.Node, sourceFile: ts.SourceFile): number {
  try {
    const start = node.getStart(sourceFile);
    return sourceFile.getLineAndCharacterOfPosition(start).line + 1;
  } catch (error) {
    // Fallback: try without sourceFile
    try {
      const start = node.getStart();
      return sourceFile.getLineAndCharacterOfPosition(start).line + 1;
    } catch {
      // Last resort: return 0 if we can't determine the line
      return 0;
    }
  }
}

export function isCallExpression(node: ts.Node, methodName?: string): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) {
    return false;
  }

  if (!methodName) {
    return true;
  }

  const expression = node.expression;
  if (ts.isPropertyAccessExpression(expression)) {
    return expression.name.text === methodName;
  }

  return false;
}

export function getCallExpressionMethodName(node: ts.CallExpression): string | undefined {
  if (ts.isPropertyAccessExpression(node.expression)) {
    return node.expression.name.text;
  }
  return undefined;
}

export function getCallExpressionObject(node: ts.CallExpression): string | undefined {
  if (ts.isPropertyAccessExpression(node.expression)) {
    const expr = node.expression.expression;
    if (ts.isIdentifier(expr)) {
      return expr.text;
    }
    if (ts.isPropertyAccessExpression(expr)) {
      return expr.getText();
    }
  }
  return undefined;
}

export function getStringLiteralValue(node: ts.Node): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return undefined;
}

export function getIdentifierName(node: ts.Node): string | undefined {
  if (ts.isIdentifier(node)) {
    return node.text;
  }
  return undefined;
}

export function findParentFunction(node: ts.Node): ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | undefined {
  let current: ts.Node | undefined = node.parent;

  while (current) {
    if (ts.isFunctionDeclaration(current) || ts.isArrowFunction(current) || ts.isFunctionExpression(current)) {
      return current;
    }
    current = current.parent;
  }

  return undefined;
}

export function getFunctionParameters(node: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression): string[] {
  return node.parameters.map((param: ts.ParameterDeclaration) => {
    if (ts.isIdentifier(param.name)) {
      return param.name.text;
    }
    return param.name.getText();
  });
}

export function isDestructuringPattern(node: ts.Node): boolean {
  return ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node);
}

export function extractDestructuredProperties(node: ts.BindingPattern): string[] {
  const properties: string[] = [];

  node.elements.forEach((element) => {
    if (ts.isBindingElement(element)) {
      if (ts.isIdentifier(element.name)) {
        properties.push(element.name.text);
      } else if (ts.isObjectBindingPattern(element.name)) {
        properties.push(...extractDestructuredProperties(element.name));
      }
    }
  });

  return properties;
}
