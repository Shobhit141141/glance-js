import * as ts from 'typescript';
import { RequestShape, FieldInfo, Route } from '../types';
import { CodebaseCrawler } from '../crawler/codebase-crawler';
import { TypeInference } from './type-inference';
import {
  getIdentifierName,
  isDestructuringPattern,
  extractDestructuredProperties,
  findParentFunction,
  getFunctionParameters,
} from '../utils/ast-helpers';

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

    // Find the handler function
    const handler = this.findHandlerFunction(sourceFile, route.handler);
    if (!handler) {
      return undefined;
    }

    const requestShape: RequestShape = {};

    // Analyze function parameters
    const parameters = getFunctionParameters(handler);
    if (parameters.length === 0) {
      return undefined;
    }

    // First parameter is typically 'req' or 'request'
    const reqParam = handler.parameters[0];
    if (!reqParam) {
      return undefined;
    }

    // Analyze req usage in the function body
    this.analyzeReqUsage(handler, reqParam, requestShape);

    return Object.keys(requestShape).length > 0 ? requestShape : undefined;
  }

  /**
   * Find handler function in source file
   */
  private findHandlerFunction(
    sourceFile: ts.SourceFile,
    handlerName: string
  ): ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | undefined {
    let found:
      | ts.FunctionDeclaration
      | ts.ArrowFunction
      | ts.FunctionExpression
      | undefined;

    const visit = (node: ts.Node) => {
      if (
        (ts.isFunctionDeclaration(node) && node.name?.text === handlerName) ||
        (ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          node.name.text === handlerName &&
          node.initializer &&
          (ts.isArrowFunction(node.initializer) ||
            ts.isFunctionExpression(node.initializer)))
      ) {
        if (ts.isFunctionDeclaration(node)) {
          found = node;
        } else if (
          ts.isVariableDeclaration(node) &&
          node.initializer &&
          (ts.isArrowFunction(node.initializer) ||
            ts.isFunctionExpression(node.initializer))
        ) {
          found = node.initializer as
            | ts.ArrowFunction
            | ts.FunctionExpression;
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
  private analyzeReqUsage(
    func: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression,
    reqParam: ts.ParameterDeclaration,
    requestShape: RequestShape
  ): void {
    const reqParamName = getIdentifierName(reqParam.name) || 'req';

    // Check if req is destructured in parameters
    if (isDestructuringPattern(reqParam.name)) {
      this.analyzeDestructuredReq(reqParam.name, requestShape);
    }

    // Analyze function body for req.body, req.query, req.params
    if (func.body) {
      this.analyzeReqProperties(func.body, reqParamName, requestShape);
    }
  }

  /**
   * Analyze destructured req parameter
   */
  private analyzeDestructuredReq(
    pattern: ts.BindingPattern,
    requestShape: RequestShape
  ): void {
    pattern.elements.forEach((element) => {
      if (ts.isBindingElement(element)) {
        const name = getIdentifierName(element.name);
        if (!name) {
          return;
        }

        // Check if it's body, query, or params
        if (name === 'body' || name === 'query' || name === 'params') {
          // Try to get destructured properties
          if (
            element.name &&
            isDestructuringPattern(element.name)
          ) {
            const properties = extractDestructuredProperties(element.name);
            const fields: Record<string, FieldInfo> = {};

            properties.forEach((prop) => {
              fields[prop] = {
                type: this.typeInference.inferTypeFromUsage(prop),
                required: !element.questionToken,
              };
            });

            if (name === 'body') {
              requestShape.body = fields;
            } else if (name === 'query') {
              requestShape.query = fields;
            } else if (name === 'params') {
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
  private analyzeReqProperties(
    body: ts.Node,
    reqParamName: string,
    requestShape: RequestShape
  ): void {
    const visit = (node: ts.Node) => {
      // Look for req.body, req.query, req.params
      if (ts.isPropertyAccessExpression(node)) {
        const objectName = getIdentifierName(node.expression);
        if (objectName === reqParamName) {
          const propertyName = getIdentifierName(node.name);
          if (propertyName === 'body' || propertyName === 'query' || propertyName === 'params') {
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
  private analyzePropertyAccess(
    node: ts.PropertyAccessExpression,
    propertyType: 'body' | 'query' | 'params',
    requestShape: RequestShape
  ): void {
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
        const fieldName = ts.isStringLiteral(index)
          ? index.text
          : index.text;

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
      if (isDestructuringPattern(left)) {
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

