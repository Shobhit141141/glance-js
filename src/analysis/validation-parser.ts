import * as ts from "typescript";
import { ValidationSchema, ZodSchema, FieldConstraints, Route } from "../types";
import { CodebaseCrawler } from "../crawler/codebase-crawler";
import { getCallExpressionMethodName, getCallExpressionObject, getIdentifierName, isCallExpression } from "../utils/ast-helpers";

export class ValidationParser {
  private crawler: CodebaseCrawler;

  constructor(crawler: CodebaseCrawler) {
    this.crawler = crawler;
  }

  /**
   * Parse validation schema for a route
   */
  parse(route: Route): ValidationSchema | undefined {
    const sourceFile = this.crawler.getSourceFile(route.sourceFile);
    if (!sourceFile) {
      return undefined;
    }

    // Look for Zod schemas in the route handler or nearby code
    const schemas = this.findZodSchemas(sourceFile, route);

    if (schemas.body || schemas.query || schemas.params) {
      return schemas;
    }

    return undefined;
  }

  /**
   * Find Zod schemas in source file related to the route
   */
  private findZodSchemas(sourceFile: ts.SourceFile, _route: Route): ValidationSchema {
    const validation: ValidationSchema = {};

    // Look for z.object() calls and schema definitions
    const zodSchemas = this.findZodObjectSchemas(sourceFile);

    // Try to match schemas to route based on variable names and context
    for (const schema of zodSchemas) {
      const parsed = this.parseZodSchema(schema);
      if (parsed) {
        // Try to infer which schema applies to body/query/params
        const schemaName = this.getSchemaVariableName(schema);
        if (schemaName) {
          const lowerName = schemaName.toLowerCase();
          if (lowerName.includes("body") || lowerName.includes("create") || lowerName.includes("update")) {
            validation.body = parsed;
          } else if (lowerName.includes("query") || lowerName.includes("filter") || lowerName.includes("search")) {
            validation.query = parsed;
          } else if (lowerName.includes("param")) {
            validation.params = parsed;
          } else {
            // Default to body if unclear
            validation.body = parsed;
          }
        }
      }
    }

    return validation;
  }

  /**
   * Find all z.object() calls in source file
   */
  private findZodObjectSchemas(sourceFile: ts.SourceFile): ts.CallExpression[] {
    const schemas: ts.CallExpression[] = [];

    const visit = (node: ts.Node) => {
      if (isCallExpression(node)) {
        const methodName = getCallExpressionMethodName(node);
        const objectName = getCallExpressionObject(node);

        // Look for z.object() or zod.object()
        if (methodName === "object" && (objectName === "z" || objectName?.endsWith(".z"))) {
          schemas.push(node);
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
    return schemas;
  }

  /**
   * Parse a Zod schema call expression
   */
  private parseZodSchema(node: ts.CallExpression): ZodSchema | undefined {
    if (node.arguments.length === 0) {
      return undefined;
    }

    const arg = node.arguments[0];
    if (!ts.isObjectLiteralExpression(arg)) {
      return undefined;
    }

    const properties: Record<string, ZodSchema> = {};
    const required: string[] = [];

    arg.properties.forEach((prop: ts.ObjectLiteralElementLike) => {
      if (ts.isPropertyAssignment(prop)) {
        const name = getIdentifierName(prop.name) || prop.name.getText();
        const schema = this.parseZodField(prop.initializer);

        if (schema) {
          properties[name] = schema;
          // Zod fields are required by default unless .optional() is called
          // We'll track required fields separately
          required.push(name);
        }
      }
    });

    return {
      type: "object",
      properties,
      required,
    };
  }

  /**
   * Parse a Zod field definition
   */
  private parseZodField(node: ts.Expression): ZodSchema | undefined {
    // Handle method chains like z.string().min(1).max(100)
    let current: ts.Node = node;
    let baseType: string = "unknown";
    const constraints: FieldConstraints = {};

    // Get base type
    if (isCallExpression(current)) {
      const methodName = getCallExpressionMethodName(current);
      if (methodName) {
        baseType = this.mapZodType(methodName);
      }

      // Traverse method chain
      let chainNode: ts.Node | undefined = current;
      while (chainNode && ts.isCallExpression(chainNode)) {
        const method = getCallExpressionMethodName(chainNode);
        if (method) {
          this.parseZodMethod(method, chainNode, constraints);
        }

        // Move to next in chain
        if (ts.isPropertyAccessExpression(chainNode.expression)) {
          chainNode = chainNode.expression.expression;
        } else {
          break;
        }
      }
    }

    return {
      type: baseType as any,
      constraints: Object.keys(constraints).length > 0 ? constraints : undefined,
    };
  }

  /**
   * Map Zod type name to our type
   */
  private mapZodType(zodType: string): string {
    const typeMap: Record<string, string> = {
      string: "string",
      number: "number",
      boolean: "boolean",
      date: "string",
      array: "array",
      object: "object",
      enum: "string",
      union: "union",
      optional: "unknown",
      nullable: "unknown",
    };

    return typeMap[zodType] || "unknown";
  }

  /**
   * Parse Zod method call for constraints
   */
  private parseZodMethod(method: string, node: ts.CallExpression, constraints: FieldConstraints): void {
    switch (method) {
      case "min":
        if (node.arguments.length > 0 && ts.isNumericLiteral(node.arguments[0])) {
          constraints.min = parseInt(node.arguments[0].text, 10);
        }
        break;

      case "max":
        if (node.arguments.length > 0 && ts.isNumericLiteral(node.arguments[0])) {
          constraints.max = parseInt(node.arguments[0].text, 10);
        }
        break;

      case "enum":
        if (node.arguments.length > 0 && ts.isArrayLiteralExpression(node.arguments[0])) {
          const enumValues: string[] = [];
          node.arguments[0].elements.forEach((elem: ts.Expression) => {
            if (ts.isStringLiteral(elem)) {
              enumValues.push(elem.text);
            }
          });
          if (enumValues.length > 0) {
            constraints.enum = enumValues;
          }
        }
        break;

      case "regex":
      case "refine":
        // Extract regex pattern if possible
        if (node.arguments.length > 0) {
          const arg = node.arguments[0];
          if (ts.isStringLiteral(arg) || ts.isRegularExpressionLiteral(arg)) {
            constraints.pattern = arg.text;
          }
        }
        break;

      case "email":
        constraints.format = "email";
        break;

      case "url":
        constraints.format = "url";
        break;

      case "uuid":
        constraints.format = "uuid";
        break;

      case "optional":
        // Mark as optional
        break;

      case "nullable":
        // Mark as nullable
        break;
    }
  }

  /**
   * Get variable name for a schema (if assigned to a variable)
   */
  private getSchemaVariableName(schema: ts.CallExpression): string | undefined {
    const parent = schema.parent;

    if (ts.isVariableDeclaration(parent)) {
      return getIdentifierName(parent.name);
    }

    if (ts.isPropertyAssignment(parent)) {
      return getIdentifierName(parent.name);
    }

    return undefined;
  }
}
