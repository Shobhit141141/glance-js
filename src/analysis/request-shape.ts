import * as ts from "typescript";
import { RequestShape, FieldInfo, Route } from "../types";
import { CodebaseCrawler } from "../crawler/codebase-crawler";
import { TypeInference } from "./type-inference";
import { getIdentifierName, extractDestructuredProperties, getFunctionParameters } from "../utils/ast-helpers";

export class RequestShapeAnalyzer {
  private crawler: CodebaseCrawler;
  private typeInference: TypeInference;
  private checker: ts.TypeChecker;

  constructor(crawler: CodebaseCrawler) {
    this.crawler = crawler;
    this.typeInference = new TypeInference();
    this.checker = crawler.getProgram().getTypeChecker();
  }

  /**
   * Analyze request shape for a route
   */
  analyze(route: Route): RequestShape | undefined {
    const sourceFile = this.crawler.getSourceFile(route.sourceFile);
    if (!sourceFile) {
      return undefined;
    }

    const requestShape: RequestShape = {};

    // Find the handler function
    const handler = this.findHandlerFunction(sourceFile, route.handler);
    if (!handler) {
      return undefined;
    }

    // Analyze function parameters
    const parameters = getFunctionParameters(handler);
    if (parameters.length === 0) {
      return undefined;
    }

    // First parameter is typically 'req' (Express) or 'request' (Fastify)
    const reqParam = handler.parameters[0];
    if (!reqParam) {
      return undefined;
    }

    // First, try to extract from TypeScript type annotation (FastifyRequest<{ Body: Type }>)
    if (reqParam.type) {
      const extracted = this.extractFromParameterType(reqParam.type);
      if (extracted && Object.keys(extracted).length > 0) {
        Object.assign(requestShape, extracted);
        if (Object.keys(requestShape).length > 0) {
          return requestShape;
        }
      }
    }

    // Fall back to analyzing request usage in the function body
    this.analyzeReqUsage(handler, reqParam, requestShape);

    return Object.keys(requestShape).length > 0 ? requestShape : undefined;
  }

  /**
   * Extract request shape from parameter type annotation
   * e.g., FastifyRequest<{ Body: SendOtpBody }> or SendOtpRequest (which is FastifyRequest<{ Body: SendOtpBody }>)
   */
  private extractFromParameterType(typeNode: ts.TypeNode): RequestShape | undefined {
    try {
      // First, try to get type arguments from the AST node directly
      if (ts.isTypeReferenceNode(typeNode)) {
        if (typeNode.typeArguments && typeNode.typeArguments.length > 0) {
          const typeArg = typeNode.typeArguments[0];
          const extracted = this.extractFromGenericTypeArg(typeArg);
          if (extracted && Object.keys(extracted).length > 0) {
            return extracted;
          }
        }
      }

      // Use type checker to resolve the type (handles type aliases)
      const type = this.checker.getTypeAtLocation(typeNode);

      // Resolve type alias if needed
      const resolvedType = type.aliasSymbol ? this.checker.getDeclaredTypeOfSymbol(type.aliasSymbol) : type;

      // Check if it's FastifyRequest<...> or similar
      const typeString = this.checker.typeToString(resolvedType);
      if (typeString.includes("FastifyRequest") || typeString.includes("Request")) {
        // Try to get type arguments from the resolved type
        const typeArgs = (resolvedType as any).typeArguments;
        if (typeArgs && typeArgs.length > 0) {
          const firstArg = typeArgs[0];
          if (firstArg) {
            return this.extractFromTypeObject(firstArg);
          }
        }

        // Also try to get from the original type
        const originalTypeArgs = (type as any).typeArguments;
        if (originalTypeArgs && originalTypeArgs.length > 0) {
          const firstArg = originalTypeArgs[0];
          if (firstArg) {
            return this.extractFromTypeObject(firstArg);
          }
        }
      }
    } catch (error) {
      // Fall through silently
    }

    return undefined;
  }

  /**
   * Extract from generic type argument { Body: Type, Query: Type, Params: Type }
   */
  private extractFromGenericTypeArg(typeArg: ts.TypeNode): RequestShape | undefined {
    const requestShape: RequestShape = {};

    if (ts.isTypeLiteralNode(typeArg)) {
      typeArg.members.forEach((member) => {
        if (ts.isPropertySignature(member) && member.name && ts.isIdentifier(member.name) && member.type) {
          const propName = member.name.text;
          const shape = this.extractTypeShape(member.type);
          if (shape) {
            if (propName === "Body") {
              requestShape.body = shape;
            } else if (propName === "Query") {
              requestShape.query = shape;
            } else if (propName === "Params") {
              requestShape.params = shape;
            }
          }
        }
      });
    }

    return Object.keys(requestShape).length > 0 ? requestShape : undefined;
  }

  /**
   * Extract from TypeScript type object (using type checker)
   */
  private extractFromTypeObject(type: ts.Type): RequestShape | undefined {
    const requestShape: RequestShape = {};

    try {
      type.getProperties().forEach((prop) => {
        const propName = prop.getName();
        if (propName === "Body" || propName === "Query" || propName === "Params") {
          const propType = this.checker.getTypeOfSymbolAtLocation(prop, prop.valueDeclaration || prop.getDeclarations()?.[0]!);
          const shape = this.extractTypeShapeFromType(propType);
          if (shape) {
            if (propName === "Body") {
              requestShape.body = shape;
            } else if (propName === "Query") {
              requestShape.query = shape;
            } else if (propName === "Params") {
              requestShape.params = shape;
            }
          }
        }
      });
    } catch {
      return undefined;
    }

    return Object.keys(requestShape).length > 0 ? requestShape : undefined;
  }

  /**
   * Extract shape from a TypeScript type (using type checker)
   */
  private extractTypeShapeFromType(type: ts.Type): Record<string, FieldInfo> | undefined {
    try {
      const shape: Record<string, FieldInfo> = {};

      type.getProperties().forEach((prop) => {
        const propType = this.checker.getTypeOfSymbolAtLocation(prop, prop.valueDeclaration || prop.getDeclarations()?.[0]!);
        const typeString = this.checker.typeToString(propType);

        shape[prop.getName()] = {
          type: this.typeInference.normalizeTypeString(typeString),
          required: !(prop.getFlags() & ts.SymbolFlags.Optional),
        };
      });

      return Object.keys(shape).length > 0 ? shape : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Extract shape from a TypeScript type node
   */
  private extractTypeShape(typeNode: ts.TypeNode): Record<string, FieldInfo> | undefined {
    try {
      const type = this.checker.getTypeAtLocation(typeNode);
      const shape: Record<string, FieldInfo> = {};

      // Get properties from the type
      type.getProperties().forEach((prop) => {
        const propType = this.checker.getTypeOfSymbolAtLocation(prop, typeNode);
        const typeString = this.checker.typeToString(propType);

        shape[prop.getName()] = {
          type: this.typeInference.normalizeTypeString(typeString),
          required: !(prop.getFlags() & ts.SymbolFlags.Optional),
        };
      });

      return Object.keys(shape).length > 0 ? shape : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Find handler function in source file
   */
  private findHandlerFunction(sourceFile: ts.SourceFile, handlerName: string): ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | undefined {
    let found: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | undefined;

    const visit = (node: ts.Node) => {
      if (
        (ts.isFunctionDeclaration(node) && node.name?.text === handlerName) ||
        (ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          node.name.text === handlerName &&
          node.initializer &&
          (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)))
      ) {
        if (ts.isFunctionDeclaration(node)) {
          found = node;
        } else if (ts.isVariableDeclaration(node) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
          found = node.initializer as ts.ArrowFunction | ts.FunctionExpression;
        }
        return;
      }
      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
    return found;
  }

  /**
   * Analyze req parameter usage in function body
   */
  private analyzeReqUsage(func: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression, reqParam: ts.ParameterDeclaration, requestShape: RequestShape): void {
    // Support both Express ('req') and Fastify ('request') parameter names
    const reqParamName = getIdentifierName(reqParam.name) || "req";

    // Check if request is destructured in parameters
    if (ts.isObjectBindingPattern(reqParam.name) || ts.isArrayBindingPattern(reqParam.name)) {
      this.analyzeDestructuredReq(reqParam.name, requestShape);
    }

    // Analyze function body for req.body/request.body, req.query/request.query, req.params/request.params
    if (func.body) {
      this.analyzeReqProperties(func.body, reqParamName, requestShape);
    }
  }

  /**
   * Analyze destructured req parameter
   */
  private analyzeDestructuredReq(pattern: ts.BindingPattern, requestShape: RequestShape): void {
    pattern.elements.forEach((element) => {
      if (ts.isBindingElement(element)) {
        const name = getIdentifierName(element.name);
        if (!name) {
          return;
        }

        // Check if it's body, query, or params
        if (name === "body" || name === "query" || name === "params") {
          // Try to get destructured properties
          if (element.name && (ts.isObjectBindingPattern(element.name) || ts.isArrayBindingPattern(element.name))) {
            const properties = extractDestructuredProperties(element.name);
            const fields: Record<string, FieldInfo> = {};

            properties.forEach((prop) => {
              fields[prop] = {
                type: this.typeInference.inferTypeFromUsage(prop),
                required: true, // Default to required for destructured params
              };
            });

            if (name === "body") {
              requestShape.body = fields;
            } else if (name === "query") {
              requestShape.query = fields;
            } else if (name === "params") {
              requestShape.params = fields;
            }
          }
        }
      }
    });
  }

  /**
   * Analyze req property access in function body
   */
  private analyzeReqProperties(body: ts.Node, reqParamName: string, requestShape: RequestShape): void {
    const visit = (node: ts.Node) => {
      // Look for req.body/request.body, req.query/request.query, req.params/request.params
      if (ts.isPropertyAccessExpression(node)) {
        const objectName = getIdentifierName(node.expression);
        // Support both 'req' (Express) and 'request' (Fastify)
        if (objectName === reqParamName || objectName === "req" || objectName === "request") {
          const propertyName = getIdentifierName(node.name);
          if (propertyName === "body" || propertyName === "query" || propertyName === "params") {
            // Look for property access on the result
            this.analyzePropertyAccess(node, propertyName, requestShape);
          }
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(body);
  }

  /**
   * Analyze property access to infer field names
   */
  private analyzePropertyAccess(node: ts.PropertyAccessExpression, propertyType: "body" | "query" | "params", requestShape: RequestShape): void {
    // Check parent for destructuring or property access
    const parent = node.parent;

    if (ts.isPropertyAccessExpression(parent)) {
      const fieldName = getIdentifierName(parent.name);
      if (fieldName) {
        if (!requestShape[propertyType]) {
          requestShape[propertyType] = {};
        }

        requestShape[propertyType]![fieldName] = {
          type: this.typeInference.inferTypeFromUsage(fieldName),
          required: false, // Best-effort, assume optional
        };
      }
    } else if (ts.isElementAccessExpression(parent)) {
      // Handle req.body['field'] or req.body[field]
      const index = parent.argumentExpression;
      if (ts.isStringLiteral(index) || ts.isIdentifier(index)) {
        const fieldName = ts.isStringLiteral(index) ? index.text : index.text;

        if (!requestShape[propertyType]) {
          requestShape[propertyType] = {};
        }

        requestShape[propertyType]![fieldName] = {
          type: this.typeInference.inferTypeFromUsage(fieldName),
          required: false,
        };
      }
    } else if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      // Handle destructuring: const { field } = req.body
      const left = parent.left;
      if (ts.isObjectBindingPattern(left) || ts.isArrayBindingPattern(left)) {
        const properties = extractDestructuredProperties(left);
        const fields: Record<string, FieldInfo> = {};

        properties.forEach((prop) => {
          fields[prop] = {
            type: this.typeInference.inferTypeFromUsage(prop),
            required: false,
          };
        });

        requestShape[propertyType] = fields;
      }
    }
  }
}
