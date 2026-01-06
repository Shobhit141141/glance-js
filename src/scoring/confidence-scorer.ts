import * as ts from "typescript";
import { Route, ConfidenceScore, RequestShape, ValidationSchema } from "../types";
import { CodebaseCrawler } from "../crawler/codebase-crawler";

export class ConfidenceScorer {
  private crawler: CodebaseCrawler;

  constructor(crawler: CodebaseCrawler) {
    this.crawler = crawler;
  }

  /**
   * Calculate confidence score for a route
   */
  calculate(route: Route, requestShape?: RequestShape, validation?: ValidationSchema): ConfidenceScore {
    const sources: Array<{ factor: string; points: number }> = [];
    let total = 0;

    // Check for Zod validation schema (+30)
    if (validation) {
      let validationPoints = 0;
      if (validation.body) validationPoints += 10;
      if (validation.query) validationPoints += 10;
      if (validation.params) validationPoints += 10;

      if (validationPoints > 0) {
        sources.push({ factor: "Zod validation schema", points: validationPoints });
        total += validationPoints;
      }
    }

    // Check for TypeScript type annotations (+20)
    const typePoints = this.checkTypeAnnotations(route);
    if (typePoints > 0) {
      sources.push({ factor: "TypeScript type annotations", points: typePoints });
      total += typePoints;
    }

    // Check for JSDoc comments (+15)
    const jsdocPoints = this.checkJSDocComments(route);
    if (jsdocPoints > 0) {
      sources.push({ factor: "JSDoc comments", points: jsdocPoints });
      total += jsdocPoints;
    }

    // Check for complete request shape detection (+20)
    if (requestShape) {
      let shapePoints = 0;
      if (requestShape.body && Object.keys(requestShape.body).length > 0) {
        shapePoints += 7;
      }
      if (requestShape.query && Object.keys(requestShape.query).length > 0) {
        shapePoints += 7;
      }
      if (requestShape.params && Object.keys(requestShape.params).length > 0) {
        shapePoints += 6;
      }

      if (shapePoints > 0) {
        sources.push({ factor: "Request shape detection", points: shapePoints });
        total += shapePoints;
      }
    }

    // Check for example data quality (+15)
    const examplePoints = this.checkExampleQuality(requestShape, validation);
    if (examplePoints > 0) {
      sources.push({ factor: "Example data quality", points: examplePoints });
      total += examplePoints;
    }

    // Cap at 100
    total = Math.min(total, 100);

    return {
      total,
      sources,
    };
  }

  /**
   * Check for TypeScript type annotations
   */
  private checkTypeAnnotations(route: Route): number {
    const sourceFile = this.crawler.getSourceFile(route.sourceFile);
    if (!sourceFile) {
      return 0;
    }

    // Find handler function
    const handler = this.findHandlerFunction(sourceFile, route.handler);
    if (!handler) {
      return 0;
    }

    let points = 0;

    // Check if handler has typed parameters
    handler.parameters.forEach((param) => {
      if (param.type) {
        points += 5;
      }
    });

    // Check return type
    if (handler.type) {
      points += 5;
    }

    // Check for interface/type definitions in the file
    const typeDefs = this.countTypeDefinitions(sourceFile);
    points += Math.min(typeDefs * 2, 10);

    return Math.min(points, 20);
  }

  /**
   * Check for JSDoc comments
   */
  private checkJSDocComments(route: Route): number {
    const sourceFile = this.crawler.getSourceFile(route.sourceFile);
    if (!sourceFile) {
      return 0;
    }

    // Find handler function
    const handler = this.findHandlerFunction(sourceFile, route.handler);
    if (!handler) {
      return 0;
    }

    // Check for JSDoc comment on function
    const hasJSDoc = ts.getJSDocCommentsAndTags(handler).length > 0;
    if (hasJSDoc) {
      return 15;
    }

    return 0;
  }

  /**
   * Check example data quality
   */
  private checkExampleQuality(requestShape?: RequestShape, validation?: ValidationSchema): number {
    let points = 0;

    if (validation) {
      // High quality if we have validation schemas
      if (validation.body) points += 5;
      if (validation.query) points += 5;
      if (validation.params) points += 5;
    } else if (requestShape) {
      // Medium quality if we have request shape
      if (requestShape.body && Object.keys(requestShape.body).length > 0) {
        points += 3;
      }
      if (requestShape.query && Object.keys(requestShape.query).length > 0) {
        points += 3;
      }
      if (requestShape.params && Object.keys(requestShape.params).length > 0) {
        points += 3;
      }
    }

    return Math.min(points, 15);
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
   * Count type definitions in source file
   */
  private countTypeDefinitions(sourceFile: ts.SourceFile): number {
    let count = 0;

    const visit = (node: ts.Node) => {
      if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)) {
        count++;
      }
      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
    return count;
  }
}
