import * as ts from 'typescript';
import { FieldInfo } from '../types';

/**
 * Infer type information from TypeScript types
 */
export class TypeInference {
  /**
   * Infer field type from TypeScript type node
   */
  inferType(typeNode: ts.TypeNode | undefined, checker: ts.TypeChecker): string {
    if (!typeNode) {
      return 'unknown';
    }

    // Handle primitive types
    if (ts.isKeywordTypeNode(typeNode)) {
      switch (typeNode.kind) {
        case ts.SyntaxKind.StringKeyword:
          return 'string';
        case ts.SyntaxKind.NumberKeyword:
          return 'number';
        case ts.SyntaxKind.BooleanKeyword:
          return 'boolean';
        case ts.SyntaxKind.VoidKeyword:
          return 'void';
        default:
          return 'unknown';
      }
    }

    // Handle type references
    if (ts.isTypeReferenceNode(typeNode)) {
      const typeName = typeNode.typeName;
      if (ts.isIdentifier(typeName)) {
        const name = typeName.text;
        if (name === 'Array' || name === 'Promise') {
          return name.toLowerCase();
        }
        return name;
      }
    }

    // Handle array types
    if (ts.isArrayTypeNode(typeNode)) {
      return 'array';
    }

    // Handle union types
    if (ts.isUnionTypeNode(typeNode)) {
      return 'union';
    }

    // Try to get type from checker
    try {
      const type = checker.getTypeAtLocation(typeNode);
      const typeString = checker.typeToString(type);
      return this.normalizeTypeString(typeString);
    } catch {
      return 'unknown';
    }
  }

  /**
   * Normalize type string from TypeScript checker
   */
  private normalizeTypeString(typeString: string): string {
    // Remove generic parameters for simplicity
    const withoutGenerics = typeString.split('<')[0].trim();

    // Map common types
    const typeMap: Record<string, string> = {
      string: 'string',
      number: 'number',
      boolean: 'boolean',
      Date: 'string', // Dates are typically serialized as strings
      object: 'object',
      any: 'unknown',
      unknown: 'unknown',
    };

    return typeMap[withoutGenerics] || withoutGenerics.toLowerCase();
  }

  /**
   * Infer field info from a property signature
   */
  inferFieldInfo(
    property: ts.PropertySignature,
    checker: ts.TypeChecker
  ): FieldInfo {
    const name = property.name?.getText() || 'unknown';
    const type = this.inferType(property.type, checker);
    const required = !property.questionToken;

    return {
      type,
      required,
    };
  }

  /**
   * Infer type from usage pattern (heuristic-based)
   */
  inferTypeFromUsage(identifier: string): string {
    const lower = identifier.toLowerCase();

    // Common patterns
    if (lower.includes('id')) {
      return 'string';
    }
    if (lower.includes('email')) {
      return 'string';
    }
    if (lower.includes('name')) {
      return 'string';
    }
    if (lower.includes('age') || lower.includes('count') || lower.includes('number')) {
      return 'number';
    }
    if (lower.includes('is') || lower.includes('has') || lower.includes('can')) {
      return 'boolean';
    }
    if (lower.includes('date') || lower.includes('time')) {
      return 'string';
    }

    return 'unknown';
  }
}

