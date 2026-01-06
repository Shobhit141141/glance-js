import * as ts from "typescript";
import { Route, RouteHandler } from "../types";
import { CodebaseCrawler } from "../crawler/codebase-crawler";
import { RouteRegistry } from "./route-registry";
import { getCallExpressionMethodName, getCallExpressionObject, getStringLiteralValue, isCallExpression, getNodeLineNumber, getFunctionParameters } from "../utils/ast-helpers";

const HTTP_METHODS = ["get", "post", "put", "delete", "patch", "head", "options", "all"];

export class RouteDiscovery {
  private crawler: CodebaseCrawler;
  private registry: RouteRegistry;

  constructor(crawler: CodebaseCrawler, registry: RouteRegistry) {
    this.crawler = crawler;
    this.registry = registry;
  }

  /**
   * Discover all routes in the codebase
   */
  discover(): Route[] {
    const sourceFiles = this.crawler.getSourceFiles();
    const routerResolver = this.crawler.getRouterResolver();

    // First pass: identify router mounts and build prefix map
    this.buildRouterPrefixMap();

    // Second pass: discover routes
    for (const sourceFile of sourceFiles) {
      this.discoverRoutesInFile(sourceFile, routerResolver);
    }

    return this.registry.getAll();
  }

  /**
   * Build map of router variables to their prefixes
   */
  private buildRouterPrefixMap(): void {
    const routerResolver = this.crawler.getRouterResolver();
    const mounts = routerResolver.getAllMounts();

    // Build a chain of router prefixes
    for (const mount of mounts) {
      const sourceFile = this.crawler.getSourceFile(mount.sourceFile);
      if (!sourceFile) {
        continue;
      }

      // Find where the router variable is defined
      const routerDef = this.findRouterDefinition(sourceFile, mount.routerVariable);

      if (routerDef) {
        routerResolver.registerPrefix(mount.routerVariable, mount.path);
      }
    }
  }

  /**
   * Find where a router variable is defined
   */
  private findRouterDefinition(sourceFile: ts.SourceFile, variableName: string): ts.VariableDeclaration | null {
    let found: ts.VariableDeclaration | null = null;

    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === variableName) {
        found = node;
        return;
      }
      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
    return found;
  }

  /**
   * Discover routes in a single source file
   */
  private discoverRoutesInFile(sourceFile: ts.SourceFile, routerResolver: ReturnType<typeof this.crawler.getRouterResolver>): void {
    const visit = (node: ts.Node) => {
      if (isCallExpression(node)) {
        const methodName = getCallExpressionMethodName(node);
        if (methodName && HTTP_METHODS.includes(methodName.toLowerCase())) {
          const route = this.parseRoute(node, sourceFile, routerResolver);
          if (route) {
            this.registry.register(route);
          }
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
  }

  /**
   * Parse a route from a call expression
   */
  private parseRoute(node: ts.CallExpression, sourceFile: ts.SourceFile, routerResolver: ReturnType<typeof this.crawler.getRouterResolver>): Route | null {
    if (node.arguments.length < 2) {
      return null;
    }

    const method = getCallExpressionMethodName(node)?.toUpperCase() || "GET";
    const pathArg = node.arguments[0];

    // Fastify pattern: fastify.get(path, options, handler) - 3 arguments
    // Fastify pattern with generics: fastify.post<{ Body: Type }>(path, handler) - 2 arguments
    // Express pattern: app.get(path, handler) - 2 arguments
    let handlerArg: ts.Node;

    if (node.arguments.length === 3) {
      // Fastify: path, options, handler
      handlerArg = node.arguments[2];
    } else {
      // Express or Fastify with generics: path, handler
      handlerArg = node.arguments[1];
    }

    const path = getStringLiteralValue(pathArg);
    if (!path) {
      return null;
    }

    // Get the object (app or router)
    const objectName = getCallExpressionObject(node);
    const routerVariable = objectName?.split(".").pop();

    // Build full path with router prefix
    const fullPath = routerResolver.buildFullPath(routerVariable, path);

    // Extract handler information
    const handler = this.extractHandlerInfo(handlerArg, sourceFile);

    const lineNumber = getNodeLineNumber(node, sourceFile);

    const route: Route = {
      method,
      path,
      fullPath,
      sourceFile: sourceFile.fileName,
      lineNumber,
      handler: handler.name,
      confidence: {
        total: 0,
        sources: [],
      },
    };

    // Extract TypeScript generic types if present (Fastify pattern: fastify.post<{ Body: Type }>)
    const genericTypes = this.extractGenericTypes(node);
    if (genericTypes) {
      (route as any).genericTypes = genericTypes;
    }

    return route;
  }

  /**
   * Extract TypeScript generic type arguments from call expression
   * e.g., fastify.post<{ Body: SendOtpBody }> -> { Body: SendOtpBody }
   */
  private extractGenericTypes(node: ts.CallExpression): { Body?: ts.TypeNode; Query?: ts.TypeNode; Params?: ts.TypeNode } | undefined {
    try {
      const foundTypes: { Body?: ts.TypeNode; Query?: ts.TypeNode; Params?: ts.TypeNode } = {};

      // Search in the node and its parents for type literal nodes with Body/Query/Params
      const searchForTypeLiteral = (n: ts.Node | undefined): void => {
        if (!n) {
          return;
        }

        try {
          if (ts.isTypeLiteralNode(n)) {
            n.members.forEach((member) => {
              if (ts.isPropertySignature(member) && member.name && ts.isIdentifier(member.name) && member.type) {
                const propName = member.name.text;
                if (propName === "Body") {
                  foundTypes.Body = member.type;
                } else if (propName === "Query") {
                  foundTypes.Query = member.type;
                } else if (propName === "Params") {
                  foundTypes.Params = member.type;
                }
              }
            });
          }
          ts.forEachChild(n, searchForTypeLiteral);
        } catch {
          // Skip nodes that cause errors
        }
      };

      // Search in the expression and nearby nodes
      if (node.expression) {
        searchForTypeLiteral(node.expression);
      }

      // Also check parent nodes (the type arguments might be on a parent)
      let parent = node.parent;
      let depth = 0;
      while (parent && depth < 3) {
        searchForTypeLiteral(parent);
        parent = parent.parent;
        depth++;
      }

      return Object.keys(foundTypes).length > 0 ? foundTypes : undefined;
    } catch {
      // If extraction fails, return undefined
      return undefined;
    }
  }

  /**
   * Extract handler function information
   */
  private extractHandlerInfo(handlerNode: ts.Node, sourceFile: ts.SourceFile): RouteHandler {
    // Try to find the function
    let func: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | undefined;

    if (ts.isFunctionExpression(handlerNode) || ts.isArrowFunction(handlerNode)) {
      func = handlerNode;
    } else if (ts.isIdentifier(handlerNode)) {
      // Find the function definition
      func = this.findFunctionDefinition(sourceFile, handlerNode.text);
    } else if (ts.isPropertyAccessExpression(handlerNode)) {
      const name = handlerNode.name?.text;
      if (name) {
        func = this.findFunctionDefinition(sourceFile, name);
      }
    }

    let name: string;
    try {
      name = func ? (ts.isFunctionDeclaration(func) && func.name ? func.name.text : "anonymous") : handlerNode.getText(sourceFile);
    } catch {
      // Fallback if getText fails
      name = "unknown";
    }

    const parameters = func ? getFunctionParameters(func) : [];

    let lineNumber: number;
    try {
      lineNumber = func ? getNodeLineNumber(func, sourceFile) : getNodeLineNumber(handlerNode, sourceFile);
    } catch {
      lineNumber = 0;
    }

    return {
      name,
      file: sourceFile.fileName,
      line: lineNumber,
      parameters,
    };
  }

  /**
   * Find function definition by name
   */
  private findFunctionDefinition(sourceFile: ts.SourceFile, name: string): ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | undefined {
    let found: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | undefined;

    const visit = (node: ts.Node) => {
      if (
        (ts.isFunctionDeclaration(node) && node.name?.text === name) ||
        (ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          node.name.text === name &&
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
}
