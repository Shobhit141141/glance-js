import * as ts from 'typescript';
import * as path from 'path';
import {
  getCallExpressionMethodName,
  getCallExpressionObject,
  getStringLiteralValue,
  isCallExpression,
} from '../utils/ast-helpers';

export interface RouterMount {
  path: string;
  routerVariable: string;
  sourceFile: string;
  lineNumber: number;
}

export class RouterResolver {
  private routerMounts: RouterMount[] = [];
  private routePrefixes: Map<string, string> = new Map();

  /**
   * Analyze source file for router mounting patterns
   */
  analyzeFile(sourceFile: ts.SourceFile): RouterMount[] {
    const mounts: RouterMount[] = [];

    const visit = (node: ts.Node) => {
      // Look for app.use(path, router) patterns
      if (isCallExpression(node, 'use')) {
        const mount = this.parseRouterMount(node, sourceFile);
        if (mount) {
          mounts.push(mount);
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
    this.routerMounts.push(...mounts);
    return mounts;
  }

  /**
   * Parse app.use('/path', router) pattern
   */
  private parseRouterMount(
    node: ts.CallExpression,
    sourceFile: ts.SourceFile
  ): RouterMount | null {
    if (node.arguments.length < 2) {
      return null;
    }

    const pathArg = node.arguments[0];
    const routerArg = node.arguments[1];

    const path = getStringLiteralValue(pathArg);
    if (!path) {
      return null;
    }

    // Get router variable name
    let routerVariable: string | undefined;
    if (ts.isIdentifier(routerArg)) {
      routerVariable = routerArg.text;
    } else if (ts.isPropertyAccessExpression(routerArg)) {
      routerVariable = routerArg.getText();
    }

    if (!routerVariable) {
      return null;
    }

    const lineNumber =
      sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1;

    return {
      path,
      routerVariable,
      sourceFile: sourceFile.fileName,
      lineNumber,
    };
  }

  /**
   * Register a route prefix for a router variable
   */
  registerPrefix(routerVariable: string, prefix: string): void {
    this.routePrefixes.set(routerVariable, prefix);
  }

  /**
   * Get route prefix for a router variable
   */
  getPrefix(routerVariable: string): string {
    return this.routePrefixes.get(routerVariable) || '';
  }

  /**
   * Build full path by combining prefixes
   */
  buildFullPath(
    routerVariable: string | undefined,
    routePath: string
  ): string {
    if (!routerVariable) {
      return routePath;
    }

    const prefix = this.getPrefix(routerVariable);
    if (!prefix) {
      return routePath;
    }

    // Normalize paths
    const normalizedPrefix = prefix.endsWith('/')
      ? prefix.slice(0, -1)
      : prefix;
    const normalizedPath = routePath.startsWith('/')
      ? routePath
      : '/' + routePath;

    return normalizedPrefix + normalizedPath;
  }

  /**
   * Get all router mounts
   */
  getAllMounts(): RouterMount[] {
    return [...this.routerMounts];
  }

  /**
   * Clear all cached data
   */
  clear(): void {
    this.routerMounts = [];
    this.routePrefixes.clear();
  }
}

