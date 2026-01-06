import * as ts from 'typescript';
import * as path from 'path';
import * as fs from 'fs';
import { ImportInfo } from '../types';

export class ImportResolver {
  private fileMap: Map<string, ts.SourceFile> = new Map();
  private importMap: Map<string, ImportInfo[]> = new Map();
  private rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = rootDir;
  }

  /**
   * Resolve imports for a given source file
   */
  resolveImports(sourceFile: ts.SourceFile): ImportInfo[] {
    const filePath = sourceFile.fileName;
    if (this.importMap.has(filePath)) {
      return this.importMap.get(filePath)!;
    }

    const imports: ImportInfo[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node)) {
        const importInfo = this.parseImportDeclaration(node, sourceFile);
        if (importInfo) {
          imports.push(importInfo);
        }
      } else if (ts.isCallExpression(node)) {
        // Handle require() calls
        if (
          ts.isIdentifier(node.expression) &&
          node.expression.text === 'require'
        ) {
          const importInfo = this.parseRequireCall(node, sourceFile);
          if (importInfo) {
            imports.push(importInfo);
          }
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
    this.importMap.set(filePath, imports);
    return imports;
  }

  /**
   * Parse ES6 import declaration
   */
  private parseImportDeclaration(
    node: ts.ImportDeclaration,
    sourceFile: ts.SourceFile
  ): ImportInfo | null {
    if (!node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) {
      return null;
    }

    const from = node.moduleSpecifier.text;
    const imported: string[] = [];
    let isDefault = false;

    if (node.importClause) {
      if (node.importClause.name) {
        imported.push(node.importClause.name.text);
        isDefault = true;
      }

      if (node.importClause.namedBindings) {
        if (ts.isNamespaceImport(node.importClause.namedBindings)) {
          imported.push(node.importClause.namedBindings.name.text);
        } else if (ts.isNamedImports(node.importClause.namedBindings)) {
          node.importClause.namedBindings.elements.forEach((element) => {
            imported.push(element.name.text);
          });
        }
      }
    }

    const resolvedPath = this.resolveImportPath(from, sourceFile.fileName);

    return {
      from,
      imported,
      isDefault,
      resolvedPath,
    };
  }

  /**
   * Parse CommonJS require() call
   */
  private parseRequireCall(
    node: ts.CallExpression,
    sourceFile: ts.SourceFile
  ): ImportInfo | null {
    if (node.arguments.length === 0) {
      return null;
    }

    const arg = node.arguments[0];
    if (!ts.isStringLiteral(arg)) {
      return null;
    }

    const from = arg.text;
    const resolvedPath = this.resolveImportPath(from, sourceFile.fileName);

    // For require(), we can't determine what's imported without analyzing usage
    return {
      from,
      imported: [],
      isDefault: false,
      resolvedPath,
    };
  }

  /**
   * Resolve import path to absolute file path
   */
  private resolveImportPath(
    importPath: string,
    fromFile: string
  ): string | undefined {
    // Skip node_modules imports for now
    if (!importPath.startsWith('.')) {
      return undefined;
    }

    const fromDir = path.dirname(fromFile);
    const resolved = path.resolve(fromDir, importPath);

    // Try different extensions
    const extensions = ['.ts', '.tsx', '.js', '.jsx', ''];
    for (const ext of extensions) {
      const withExt = resolved + ext;
      if (fs.existsSync(withExt) && fs.statSync(withExt).isFile()) {
        return withExt;
      }

      // Try index files
      const indexFile = path.join(withExt, 'index' + ext);
      if (fs.existsSync(indexFile) && fs.statSync(indexFile).isFile()) {
        return indexFile;
      }
    }

    return undefined;
  }

  /**
   * Get all imports for a file
   */
  getImports(filePath: string): ImportInfo[] {
    return this.importMap.get(filePath) || [];
  }

  /**
   * Clear cached imports
   */
  clearCache(): void {
    this.importMap.clear();
  }
}

