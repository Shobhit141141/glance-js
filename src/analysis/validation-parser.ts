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

    // First, try to parse Fastify route options (TypeBox schemas)
    const fastifySchemas = this.parseFastifyRouteOptions(route, sourceFile);
    if (fastifySchemas && (fastifySchemas.body || fastifySchemas.query || fastifySchemas.params)) {
      return fastifySchemas;
    }

    // Fall back to Zod schemas in the route handler or nearby code
    const zodSchemas = this.findZodSchemas(sourceFile, route);

    if (zodSchemas.body || zodSchemas.query || zodSchemas.params) {
      return zodSchemas;
    }

    return undefined;
  }

  /**
   * Parse Fastify route options to extract TypeBox schemas
   */
  private parseFastifyRouteOptions(route: Route, sourceFile: ts.SourceFile): ValidationSchema | undefined {
    // Find the route call expression at the given line number
    const routeCall = this.findRouteCallExpression(sourceFile, route.lineNumber);
    if (!routeCall || routeCall.arguments.length < 3) {
      return undefined;
    }

    // Fastify pattern: fastify.get(path, options, handler)
    const optionsArg = routeCall.arguments[1];
    if (!ts.isObjectLiteralExpression(optionsArg)) {
      return undefined;
    }

    const validation: ValidationSchema = {};

    // Look for schema property in options
    const schemaProp = optionsArg.properties.find(
      (prop: ts.ObjectLiteralElementLike) => ts.isPropertyAssignment(prop) && getIdentifierName(prop.name) === "schema"
    ) as ts.PropertyAssignment | undefined;

    if (!schemaProp || !ts.isObjectLiteralExpression(schemaProp.initializer)) {
      return undefined;
    }

    const schemaObj = schemaProp.initializer;

    // Extract body, query, params schemas
    schemaObj.properties.forEach((prop) => {
      if (ts.isPropertyAssignment(prop)) {
        const propName = getIdentifierName(prop.name);
        if (propName === "body" || propName === "query" || propName === "querystring" || propName === "params") {
          const parsed = this.parseTypeBoxSchema(prop.initializer);
          if (parsed) {
            if (propName === "body") {
              validation.body = parsed;
            } else if (propName === "query" || propName === "querystring") {
              validation.query = parsed;
            } else if (propName === "params") {
              validation.params = parsed;
            }
          }
        }
      }
    });

    return Object.keys(validation).length > 0 ? validation : undefined;
  }

  /**
   * Find route call expression at a specific line number
   */
  private findRouteCallExpression(sourceFile: ts.SourceFile, lineNumber: number): ts.CallExpression | undefined {
    let found: ts.CallExpression | undefined;

    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const nodeLine = sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        if (nodeLine === lineNumber) {
          found = node;
          return;
        }
      }
      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
    return found;
  }

  /**
   * Parse a TypeBox schema (Type.Object, Type.String, etc.)
   */
  private parseTypeBoxSchema(node: ts.Expression): ZodSchema | undefined {
    // Handle Type.Object({ ... })
    if (ts.isCallExpression(node)) {
      const methodName = getCallExpressionMethodName(node);
      if (methodName === "Object") {
        return this.parseTypeBoxObject(node);
      }
    }

    // Handle variable reference (e.g., analyticsQuerySchema)
    if (ts.isIdentifier(node)) {
      const sourceFile = node.getSourceFile();
      if (sourceFile) {
        const schemaVar = this.findTypeBoxSchemaVariable(node.text, sourceFile);
        if (schemaVar) {
          return this.parseTypeBoxSchema(schemaVar);
        }
      }
    }

    return undefined;
  }

  /**
   * Parse Type.Object({ ... })
   */
  private parseTypeBoxObject(node: ts.CallExpression): ZodSchema | undefined {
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
        const schema = this.parseTypeBoxField(prop.initializer);

        if (schema) {
          properties[name] = schema;
          // TypeBox fields are required unless wrapped in Type.Optional()
          if (!this.isOptionalType(prop.initializer)) {
            required.push(name);
          }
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
   * Parse a TypeBox field (Type.String(), Type.Number(), etc.)
   */
  private parseTypeBoxField(node: ts.Expression): ZodSchema | undefined {
    let baseType: string = "unknown";
    const constraints: FieldConstraints = {};

    // Handle Type.Optional(Type.String())
    if (ts.isCallExpression(node)) {
      const methodName = getCallExpressionMethodName(node);
      if (methodName === "Optional") {
        const innerType = node.arguments[0];
        const innerSchema = this.parseTypeBoxField(innerType);
        if (innerSchema) {
          return { ...innerSchema, constraints: { ...innerSchema.constraints, ...constraints } };
        }
        return undefined;
      }

      // Handle Type.Union([...])
      if (methodName === "Union") {
        return { type: "union", constraints };
      }

      // Handle Type.Enum(...)
      if (methodName === "Enum") {
        return { type: "string", constraints: { ...constraints } };
      }

      // Handle base types: Type.String(), Type.Number(), etc.
      if (methodName) {
        baseType = this.mapTypeBoxType(methodName);
        this.parseTypeBoxConstraints(node, constraints);
      }
    }

    return {
      type: baseType as any,
      constraints: Object.keys(constraints).length > 0 ? constraints : undefined,
    };
  }

  /**
   * Check if a type is wrapped in Type.Optional()
   */
  private isOptionalType(node: ts.Expression): boolean {
    if (ts.isCallExpression(node)) {
      const methodName = getCallExpressionMethodName(node);
      return methodName === "Optional";
    }
    return false;
  }

  /**
   * Parse TypeBox constraints (format, minLength, etc.)
   */
  private parseTypeBoxConstraints(node: ts.CallExpression, constraints: FieldConstraints): void {
    if (node.arguments.length === 0) {
      return;
    }

    const arg = node.arguments[0];
    if (!ts.isObjectLiteralExpression(arg)) {
      return;
    }

    arg.properties.forEach((prop) => {
      if (ts.isPropertyAssignment(prop)) {
        const propName = getIdentifierName(prop.name);
        if (propName === "format") {
          if (ts.isStringLiteral(prop.initializer)) {
            constraints.format = prop.initializer.text;
          }
        } else if (propName === "minLength" || propName === "minimum") {
          if (ts.isNumericLiteral(prop.initializer)) {
            constraints.min = parseInt(prop.initializer.text, 10);
          }
        } else if (propName === "maxLength" || propName === "maximum") {
          if (ts.isNumericLiteral(prop.initializer)) {
            constraints.max = parseInt(prop.initializer.text, 10);
          }
        }
      }
    });
  }

  /**
   * Map TypeBox type name to our type
   */
  private mapTypeBoxType(typeBoxType: string): string {
    const typeMap: Record<string, string> = {
      String: "string",
      Number: "number",
      Boolean: "boolean",
      Date: "string",
      Array: "array",
      Object: "object",
      Union: "union",
      Enum: "string",
    };

    return typeMap[typeBoxType] || "unknown";
  }

  /**
   * Find TypeBox schema variable definition
   */
  private findTypeBoxSchemaVariable(varName: string, sourceFile: ts.SourceFile): ts.Expression | undefined {
    let found: ts.Expression | undefined;

    const visit = (node: ts.Node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === varName &&
        node.initializer
      ) {
        found = node.initializer;
        return;
      }
      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
    return found;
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
